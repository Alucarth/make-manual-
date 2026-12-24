import io
import json
import os
import re
import struct
import sys
from pathlib import Path

from PIL import Image, ImageDraw

HOST_NAME = "com.mimanual.bridge"
MAX_NATIVE_MESSAGE = 64 * 1024 * 1024

BASE_DIR = Path.home() / "Manuales"
STATE_DIR = Path(os.environ.get("XDG_STATE_HOME", str(Path.home() / ".local" / "state"))) / "makeusermanual"
SOCKET_PATH = STATE_DIR / "manual.sock"
STATE_FILE = STATE_DIR / "state.json"
DEBUG_FILE = STATE_DIR / "debug.log"


def debug_log(text):
    import datetime
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%H:%M:%S")
    with DEBUG_FILE.open("a", encoding="utf-8") as f:
        f.write(f"{stamp} {text}\n")


def read_native_message(stream):
    header = stream.read(4)
    if not header:
        return None
    if len(header) < 4:
        raise EOFError("Cabecera truncada")
    length = struct.unpack("<I", header)[0]
    if length > MAX_NATIVE_MESSAGE:
        raise ValueError("Mensaje nativo demasiado grande")
    chunks = []
    remaining = length
    while remaining:
        chunk = stream.read(remaining)
        if not chunk:
            raise EOFError("Mensaje nativo truncado")
        chunks.append(chunk)
        remaining -= len(chunk)
    return json.loads(b"".join(chunks).decode("utf-8"))


def write_native_message(stream, obj):
    data = json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    stream.write(struct.pack("<I", len(data)) + data)
    stream.flush()


def send_json_line(sock, obj):
    sock.sendall((json.dumps(obj, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8"))


def iter_json_lines(stream):
    for line in stream:
        line = line.strip()
        if not line:
            continue
        try:
            yield json.loads(line.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            continue


def sanitize_project(name):
    name = re.sub(r"[^\w\- .]", "", (name or "")).strip()
    if not name or name.startswith(".") or ".." in name or len(name) > 80:
        raise ValueError("Nombre de proyecto inválido")
    target = (BASE_DIR / name).resolve()
    if target.parent != BASE_DIR.resolve():
        raise ValueError("Nombre de proyecto fuera de " + str(BASE_DIR))
    return name


def project_dir(name):
    return BASE_DIR / sanitize_project(name)


def load_state():
    if STATE_FILE.exists():
        try:
            data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except (ValueError, OSError):
            pass
    return {"listening": False, "tabId": None, "tabTitle": "", "url": "", "project": "mi-manual"}


def save_state(state):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(STATE_FILE)


def steps_path(project):
    return project_dir(project) / "steps.json"


def load_steps(project):
    path = steps_path(project)
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("steps"), list):
                return data["steps"]
        except (ValueError, OSError):
            pass
    return []


def save_steps(project, steps):
    path = steps_path(project)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"name": project, "steps": steps}, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def annotate_png(png_bytes, x, y, dpr=1.0, radius=22, viewport=None):
    img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
    if viewport and viewport[0] > 0 and viewport[1] > 0:
        sx = img.width / float(viewport[0])
        sy = img.height / float(viewport[1])
    else:
        sx = sy = max(0.5, float(dpr or 1.0))
    scale = (sx + sy) / 2
    cx, cy = float(x) * sx, float(y) * sy
    r = radius * scale
    width = max(2, round(4 * scale))
    ring = (cx - r, cy - r, cx + r, cy + r)

    overlay = Image.new("RGBA", img.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    draw.ellipse(ring, fill=(255, 178, 72, 100), outline=(255, 146, 0, 230), width=width)

    out = io.BytesIO()
    Image.alpha_composite(img, overlay).convert("RGB").save(out, format="PNG")
    return out.getvalue()
