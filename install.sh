#!/usr/bin/env bash
set -euo pipefail

EXTENSION_ID="${1:-}"
BROWSER="${2:-chrome}"

if [[ ! "$EXTENSION_ID" =~ ^[a-p]{32}$ ]]; then
  echo "Uso: $0 <ID_DE_32_CARACTERES_DE_LA_EXTENSION> [chrome|chromium]" >&2
  echo "Obtén el ID en chrome://extensions con el modo desarrollador activado." >&2
  exit 1
fi

case "$BROWSER" in
  chrome) HOST_DIR="$HOME/.config/google-chrome/NativeMessagingHosts" ;;
  chromium) HOST_DIR="$HOME/.config/chromium/NativeMessagingHosts" ;;
  *) echo "Navegador no soportado: $BROWSER" >&2; exit 1 ;;
esac

ROOT="$(cd "$(dirname "$0")" && pwd)"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/manual-maker"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"

mkdir -p "$DATA_DIR" "$HOST_DIR" "$APPS_DIR"
cp -r "$ROOT/extension" "$ROOT/native" "$ROOT/app" "$DATA_DIR/"
chmod +x "$DATA_DIR/native/manual_bridge.py" "$DATA_DIR/native/manual_daemon.py" "$DATA_DIR/app/manual_app.py"

python3 - "$DATA_DIR/native/manual_bridge.py" "$EXTENSION_ID" "$HOST_DIR/com.mimanual.bridge.json" <<'PY'
import json, sys
path, ext_id, manifest = sys.argv[1:]
data = {
    "name": "com.mimanual.bridge",
    "description": "Puente local de Manual Maker",
    "path": path,
    "type": "stdio",
    "allowed_origins": [f"chrome-extension://{ext_id}/"],
}
with open(manifest, "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2, ensure_ascii=False)
    f.write("\n")
PY

cat > "$APPS_DIR/manual-maker.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Manual Maker
Comment=Crear manuales de usuario basados en capturas de pestañas
Exec=python3 $DATA_DIR/app/manual_app.py
Terminal=false
Categories=Graphics;Utility;
DESKTOP

echo "Instalado en $DATA_DIR"
echo "Abre chrome://extensions, activa modo desarrollador y carga descomprimida: $DATA_DIR/extension"
echo "Manifiesto nativo: $HOST_DIR/com.mimanual.bridge.json"
