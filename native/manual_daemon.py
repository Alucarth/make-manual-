#!/usr/bin/env python3
import base64
import json
import os
import signal
import subprocess
import socketserver
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (
    SOCKET_PATH, STATE_DIR, annotate_png, debug_log, iter_json_lines,
    load_state, load_steps, project_dir, sanitize_project, save_state, save_steps
)

CLIENTS = set()
CLIENTS_LOCK = threading.Lock()
STATE = load_state()


def state_payload():
    project = STATE.get("project", "mi-manual")
    return {
        "state": dict(STATE),
        "steps": load_steps(project),
    }


def broadcast(obj):
    data = (json.dumps(obj, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")
    with CLIENTS_LOCK:
        dead = []
        for client in list(CLIENTS):
            try:
                client.sendall(data)
            except OSError:
                dead.append(client)
        for client in dead:
            CLIENTS.discard(client)


def broadcast_state():
    broadcast({"type": "state", **state_payload()})


def renumber_steps(project, steps):
    folder = project_dir(project)
    renames = []
    for idx, step in enumerate(steps, 1):
        old = Path(step["file"])
        new = folder / f"{idx:03d}.png"
        if old != new and old.exists():
            renames.append((old, new))
    for old, new in renames:
        old.replace(new.with_suffix(".png.tmp"))
    for old, new in renames:
        new.with_suffix(".png.tmp").replace(new)
    for idx, step in enumerate(steps, 1):
        step["number"] = idx
        step["file"] = str(folder / f"{idx:03d}.png")


def dispatch(msg):
    kind = msg.get("type")
    req_id = msg.get("req_id")
    if kind in ("start", "stop", "stop_listener", "capture", "debug"):
        debug_log(f"{kind} {json.dumps({k: v for k, v in msg.items() if k not in ('png_base64', 'req_id')}, ensure_ascii=False)[:300]}")

    def ok(**extra):
        return {"type": "ok", "req_id": req_id, **extra}

    if kind == "get_state":
        return ok(**state_payload())

    if kind == "set_project":
        name = sanitize_project(msg.get("project") or STATE.get("project") or "mi-manual")
        project_dir(name)
        steps = load_steps(name)
        save_steps(name, steps)
        STATE["project"] = name
        save_state(STATE)
        broadcast_state()
        return ok(**state_payload())

    if kind == "start":
        name = sanitize_project(msg.get("project") or STATE.get("project") or "mi-manual")
        project_dir(name)
        save_steps(name, load_steps(name))
        STATE.update({
            "listening": True,
            "tabId": msg.get("tabId"),
            "tabTitle": msg.get("tabTitle", ""),
            "url": msg.get("url", ""),
            "project": name,
        })
        save_state(STATE)
        broadcast_state()
        return ok(**state_payload())

    if kind in ("stop", "stop_listener"):
        STATE["listening"] = False
        STATE["tabId"] = None
        STATE["tabTitle"] = ""
        STATE["url"] = ""
        save_state(STATE)
        broadcast_state()
        return ok(**state_payload())

    if kind == "open_folder":
        folder = project_dir(STATE.get("project") or "mi-manual")
        folder.mkdir(parents=True, exist_ok=True)
        subprocess.Popen(["xdg-open", str(folder)], start_new_session=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return ok(file=str(folder))

    if kind == "get_image":
        name = sanitize_project(STATE.get("project") or "mi-manual")
        steps = load_steps(name)
        number = int(msg.get("number", 0))
        step = next((s for s in steps if s["number"] == number), None)
        if step is None or not Path(step["file"]).exists():
            raise ValueError("Imagen no encontrada")
        data = base64.b64encode(Path(step["file"]).read_bytes()).decode("ascii")
        return ok(data_url="data:image/png;base64," + data)

    if kind == "notify":
        broadcast({"type": "notice", "message": str(msg.get("message", ""))})
        return ok()

    if kind == "capture":
        if not STATE.get("listening"):
            raise ValueError("El listener no está activo")
        raw = base64.b64decode(msg.get("png_base64", ""))
        if not raw:
            raise ValueError("Captura vacía")
        name = sanitize_project(STATE.get("project") or "mi-manual")
        folder = project_dir(name)
        steps = load_steps(name)
        number = len(steps) + 1
        viewport = (float(msg.get("vw") or 0), float(msg.get("vh") or 0))
        annotated = annotate_png(raw, float(msg.get("x", 0)), float(msg.get("y", 0)),
                                 float(msg.get("dpr", 1)), viewport=viewport)
        filename = f"{number:03d}.png"
        target = str(msg.get("target") or "").strip()
        path = folder / filename
        path.write_bytes(annotated)
        step = {
            "number": number,
            "file": str(path),
            "x": msg.get("x", 0),
            "y": msg.get("y", 0),
            "dpr": msg.get("dpr", 1),
            "target": target,
            "title": str(msg.get("title") or ""),
            "url": str(msg.get("url") or ""),
            "caption": f"Paso {number}: haz clic en {target}" if target else f"Paso {number}",
        }
        steps.append(step)
        save_steps(name, steps)
        broadcast_state()
        return ok(number=number, file=str(path))

    if kind == "update_caption":
        name = sanitize_project(STATE.get("project") or "mi-manual")
        steps = load_steps(name)
        number = int(msg.get("number", 0))
        for step in steps:
            if step["number"] == number:
                step["caption"] = str(msg.get("caption", ""))
                break
        save_steps(name, steps)
        broadcast_state()
        return ok()

    if kind == "delete_step":
        name = sanitize_project(STATE.get("project") or "mi-manual")
        steps = load_steps(name)
        number = int(msg.get("number", 0))
        matches = [s for s in steps if s["number"] == number]
        steps = [s for s in steps if s["number"] != number]
        for step in matches:
            Path(step["file"]).unlink(missing_ok=True)
        renumber_steps(name, steps)
        save_steps(name, steps)
        broadcast_state()
        return ok()

    if kind == "export_markdown":
        name = sanitize_project(STATE.get("project") or "mi-manual")
        steps = load_steps(name)
        lines = [f"# Manual de usuario: {name}", ""]
        for step in steps:
            lines += [f"## Paso {step['number']}", "", step.get("caption", ""), "",
                      f"![Paso {step['number']}]({Path(step['file']).name})", ""]
        out = project_dir(name) / "manual.md"
        out.write_text("\n".join(lines), encoding="utf-8")
        return ok(file=str(out))

    raise ValueError("Mensaje desconocido: " + str(kind))


class Handler(socketserver.StreamRequestHandler):
    def setup(self):
        super().setup()
        with CLIENTS_LOCK:
            CLIENTS.add(self.request)

    def finish(self):
        with CLIENTS_LOCK:
            CLIENTS.discard(self.request)
        super().finish()

    def handle(self):
        try:
            self.wfile.write((json.dumps({"type": "state", **state_payload()},
                                        separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8"))
            self.wfile.flush()
        except OSError:
            return
        for msg in iter_json_lines(self.rfile):
            try:
                reply = dispatch(msg)
            except Exception as err:
                reply = {"type": "error", "req_id": msg.get("req_id"), "message": str(err)}
            if reply is not None:
                try:
                    self.wfile.write((json.dumps(reply, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8"))
                    self.wfile.flush()
                except OSError:
                    break


class Server(socketserver.ThreadingUnixStreamServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    os.umask(0o077)
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    if SOCKET_PATH.exists():
        probe = __import__("socket").socket(__import__("socket").AF_UNIX)
        try:
            probe.connect(str(SOCKET_PATH))
            print("Daemon ya en ejecución", file=sys.stderr)
            return 0
        except OSError:
            SOCKET_PATH.unlink()
        finally:
            probe.close()

    server = Server(str(SOCKET_PATH), Handler)
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=server.shutdown, daemon=True).start())
    try:
        server.serve_forever()
    finally:
        server.server_close()
        SOCKET_PATH.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
