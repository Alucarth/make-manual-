#!/usr/bin/env python3
import json
import socket
import subprocess
import sys
import time
from pathlib import Path

import gi

gi.require_version("Gtk", "4.0")
from gi.repository import Gio, GLib, Gtk, Pango

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "native"))
from common import SOCKET_PATH, project_dir, sanitize_project

DAEMON = Path(__file__).resolve().parent.parent / "native" / "manual_daemon.py"


class ManualApp(Gtk.Application):
    def __init__(self):
        super().__init__(application_id="org.mimanual.ManualMaker")
        self.sock = None
        self.source_id = None
        self.buffer = b""
        self.state = {}
        self.steps = []
        self.selected_step = None
        self.updating_project = False

    def connect_daemon(self):
        for _ in range(25):
            sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            try:
                sock.connect(str(SOCKET_PATH))
                sock.setblocking(False)
                self.sock = sock
                self.source_id = GLib.io_add_watch(
                    sock, GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, self.on_socket
                )
                self.send({"type": "get_state"})
                return True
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
        self.set_status("No se pudo conectar con el daemon local", True)
        GLib.timeout_add_seconds(2, self.retry_connection)
        return False

    def retry_connection(self):
        if self.sock is None:
            self.connect_daemon()
        return self.sock is None

    def disconnect(self):
        if self.source_id is not None:
            GLib.source_remove(self.source_id)
            self.source_id = None
        if self.sock is not None:
            self.sock.close()
            self.sock = None
        self.buffer = b""
        self.set_status("Daemon desconectado, reconectando…", True)
        GLib.timeout_add_seconds(2, self.retry_connection)

    def send(self, msg):
        if self.sock is None:
            return
        try:
            self.sock.sendall((json.dumps(msg, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8"))
        except OSError:
            self.disconnect()

    def on_socket(self, sock, condition):
        try:
            data = sock.recv(65536)
        except OSError:
            data = b""
        if data:
            self.buffer += data
            while b"\n" in self.buffer:
                line, self.buffer = self.buffer.split(b"\n", 1)
                try:
                    self.on_message(json.loads(line.decode("utf-8")))
                except (ValueError, UnicodeDecodeError):
                    pass
        if not data or (condition & (GLib.IO_HUP | GLib.IO_ERR)):
            self.disconnect()
            return False
        return True

    def on_message(self, msg):
        kind = msg.get("type")
        if kind == "state":
            self.state = msg.get("state", {})
            self.steps = msg.get("steps", [])
            self.refresh()
        elif kind == "notice":
            self.set_status(msg.get("message", ""))
        elif kind == "error":
            self.set_status(msg.get("message", "Error del daemon"), True)

    def set_status(self, text, error=False):
        if not hasattr(self, "status_label"):
            return
        self.status_label.set_label(text)
        self.status_label.add_css_class("error" if error else "dim-label")
        if not error:
            self.status_label.remove_css_class("error")

    def do_activate(self):
        self.status_label = Gtk.Label(label="Conectando…", xalign=0, hexpand=True,
                                     ellipsize=Pango.EllipsizeMode.END)
        self.status_label.add_css_class("dim-label")

        self.project_entry = Gtk.Entry(placeholder_text="Nombre del proyecto", width_chars=28)
        self.project_entry.connect("activate", lambda *_: self.load_project())

        load_btn = Gtk.Button(label="Cargar proyecto")
        load_btn.connect("clicked", lambda *_: self.load_project())

        open_btn = Gtk.Button(label="Abrir carpeta")
        open_btn.connect("clicked", lambda *_: self.open_folder())

        export_btn = Gtk.Button(label="Exportar Markdown")
        export_btn.connect("clicked", lambda *_: self.send({"type": "export_markdown"}))

        stop_btn = Gtk.Button(label="Detener listener")
        stop_btn.add_css_class("destructive-action")
        stop_btn.connect("clicked", lambda *_: self.send({"type": "stop_listener"}))

        clear_all_btn = Gtk.Button(label="Eliminar todas")
        clear_all_btn.add_css_class("destructive-action")
        clear_all_btn.connect("clicked", lambda *_: self.clear_all_steps())

        compact_btn = Gtk.Button(label="Modo compacto")
        compact_btn.connect("clicked", lambda *_: self.toggle_compact())

        top = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, margin_top=8, margin_bottom=8,
                      margin_start=12, margin_end=12)
        top.append(self.project_entry)
        top.append(load_btn)
        top.append(open_btn)
        top.append(export_btn)
        top.append(stop_btn)
        top.append(clear_all_btn)
        top.append(compact_btn)

        bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=12, margin_start=12, margin_end=12,
                      margin_bottom=6)
        bar.append(self.status_label)

        self.step_list = Gtk.ListBox(selection_mode=Gtk.SelectionMode.SINGLE)
        self.step_list.connect("row-selected", self.on_row_selected)
        left = Gtk.ScrolledWindow(hexpand=True, vexpand=True, min_content_width=320)
        left.set_child(self.step_list)

        self.preview = Gtk.Picture(content_fit=Gtk.ContentFit.CONTAIN, hexpand=True, vexpand=True)
        preview_frame = Gtk.Frame(label="Vista previa", hexpand=True, vexpand=True, margin_start=12, margin_end=12)
        preview_frame.set_child(self.preview)

        self.caption_entry = Gtk.Entry(placeholder_text="Texto del paso")
        self.caption_entry.connect("activate", lambda *_: self.save_caption())
        save_caption_btn = Gtk.Button(label="Guardar texto")
        save_caption_btn.connect("clicked", lambda *_: self.save_caption())
        delete_btn = Gtk.Button(label="Eliminar paso")
        delete_btn.add_css_class("destructive-action")
        delete_btn.connect("clicked", lambda *_: self.delete_step())

        controls = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, margin_top=8, margin_bottom=8,
                           margin_start=12, margin_end=12)
        controls.append(self.caption_entry)
        controls.append(save_caption_btn)
        controls.append(delete_btn)

        right = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        right.append(preview_frame)
        right.append(controls)

        paned = Gtk.Paned(orientation=Gtk.Orientation.HORIZONTAL, wide_handle=True, vexpand=True, hexpand=True)
        paned.set_start_child(left)
        paned.set_end_child(right)
        paned.set_position(380)

        main = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        main.append(top)
        main.append(bar)
        main.append(paned)

        self.window = Gtk.ApplicationWindow(application=self, title="Manual Maker",
                                            default_width=1120, default_height=720)
        self.paned = paned
        self.left_panel = left
        self.compact = False
        self.window.set_child(main)
        self.window.present()

        self.connect_daemon()

    def toggle_compact(self):
        self.compact = not self.compact
        self.left_panel.set_visible(not self.compact)
        self.paned.set_position(0 if self.compact else 380)
        self.window.set_default_size(420 if self.compact else 1120, 720)

    def refresh(self):
        project = self.state.get("project", "")
        if not self.updating_project and self.project_entry.get_text() != project:
            self.updating_project = True
            self.project_entry.set_text(project)
            self.updating_project = False

        if self.state.get("listening"):
            title = self.state.get("tabTitle") or ("pestaña " + str(self.state.get("tabId")))
            self.set_status(f"ESCUCHANDO: {title}  ·  proyecto: {project}")
        else:
            self.set_status(f"Detenido  ·  selecciona una pestaña e inicia el listener  ·  proyecto: {project}")

        self.step_list.freeze_child_notify()
        self.step_list.remove_all()
        for step in self.steps:
            row = Gtk.ListBoxRow()
            box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=10, margin=6)
            if step.get("pending") or not os.path.exists(step["file"]):
                thumb = Gtk.Spinner(spinning=True)
                thumb.set_size_request(96, 56)
            else:
                thumb = Gtk.Picture.new_for_filename(step["file"])
                thumb.set_content_fit(Gtk.ContentFit.CONTAIN)
                thumb.set_size_request(96, 56)
            box.append(thumb)
            text = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=2, hexpand=True)
            num = Gtk.Label(label=f"Paso {step['number']}", xalign=0)
            num.add_css_class("dim-label")
            caption_text = "Procesando imagen…" if step.get("pending") else step.get("caption", "")
            caption = Gtk.Label(label=caption_text, xalign=0,
                                ellipsize=Pango.EllipsizeMode.END, wrap=True)
            text.append(num)
            text.append(caption)
            box.append(text)
            row.set_child(box)
            row.step_number = step["number"]
            self.step_list.append(row)
        self.step_list.thaw_child_notify()

        if self.selected_step is not None:
            self.step_list.select_row(self.find_row(self.selected_step))
        elif self.steps:
            self.step_list.select_row(self.step_list.get_row_at_index(0))

    def find_row(self, number):
        for i in range(len(self.steps)):
            row = self.step_list.get_row_at_index(i)
            if getattr(row, "step_number", None) == number:
                return row
        return None

    def on_row_selected(self, list_box, row):
        if row is None:
            return
        number = getattr(row, "step_number", None)
        step = next((s for s in self.steps if s["number"] == number), None)
        if step is None:
            return
        self.selected_step = number
        self.preview.set_filename(step["file"])
        self.caption_entry.set_text(step.get("caption", ""))

    def save_caption(self):
        if self.selected_step is None:
            return
        self.send({"type": "update_caption", "number": self.selected_step,
                   "caption": self.caption_entry.get_text()})

    def delete_step(self):
        if self.selected_step is None:
            return
        self.send({"type": "delete_step", "number": self.selected_step})
        self.selected_step = None

    def clear_all_steps(self):
        self.send({"type": "clear_steps"})
        self.selected_step = None

    def load_project(self):
        try:
            name = sanitize_project(self.project_entry.get_text())
        except ValueError as err:
            self.set_status(str(err), True)
            return
        self.send({"type": "set_project", "project": name})

    def open_folder(self):
        try:
            folder = project_dir(self.state.get("project") or self.project_entry.get_text())
        except ValueError as err:
            self.set_status(str(err), True)
            return
        folder.mkdir(parents=True, exist_ok=True)
        Gio.AppInfo.launch_default_for_uri(folder.as_uri(), None)


if __name__ == "__main__":
    raise SystemExit(ManualApp().run(sys.argv))
