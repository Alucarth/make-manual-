#!/usr/bin/env python3
import json
import socket
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import SOCKET_PATH, iter_json_lines, read_native_message, write_native_message

DAEMON = Path(__file__).resolve().parent / "manual_daemon.py"


def connect_or_spawn():
    for _ in range(25):
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            sock.connect(str(SOCKET_PATH))
            return sock
        except OSError:
            sock.close()
            if not SOCKET_PATH.exists():
                subprocess.Popen(
                    [sys.executable, str(DAEMON)],
                    start_new_session=True,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            time.sleep(0.2)
    raise RuntimeError("No se pudo conectar con el daemon local")


def main():
    sock = connect_or_spawn()
    stream = sock.makefile("rb")
    seq = 0
    try:
        while True:
            msg = read_native_message(sys.stdin.buffer)
            if msg is None:
                break
            seq += 1
            req_id = msg.get("req_id") or f"chrome-{seq}"
            msg["req_id"] = req_id
            sock.sendall((json.dumps(msg, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8"))
            for reply in iter_json_lines(stream):
                if reply.get("req_id") == req_id or (reply.get("type") == "error" and reply.get("req_id") is None):
                    write_native_message(sys.stdout.buffer, reply)
                    break
    finally:
        stream.close()
        sock.close()
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        write_native_message(sys.stdout.buffer, {"type": "error", "message": str(err)})
        raise SystemExit(1)
