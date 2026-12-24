# Manual Maker — Manual de instalación

Manual Maker es una herramienta local (sin backend) para crear manuales de usuario a partir de capturas de una pestaña de Chrome/Chromium en Arch Linux.

Componentes:
- Extensión de Chrome (Manifest V3): detecta la pestaña y captura el clic.
- Host nativo (`com.mimanual.bridge`): puente entre Chrome y la app local.
- Daemon local Python: guarda capturas, dibuja el círculo y genera el manual.
- App GTK4 (opcional): visor/editor de pasos.

Las capturas se guardan en `~/Manuales/<proyecto>/` como `001.png`, `002.png`, etc., junto con `steps.json` y `manual.md`.

## 1. Requisitos

- Arch Linux
- Google Chrome o Chromium
- Python 3
- GTK4 + PyGObject (para la app de escritorio)
- Pillow (para dibujar el círculo en la captura)

Instalar dependencias:

```bash
sudo pacman -S --needed gtk4 python-gobject python-pillow
```

> Si usas Google Chrome desde AUR, instálalo con tu helper habitual (por ejemplo `yay -S google-chrome`).

## 2. Obtener el código

Clona o copia este proyecto en una carpeta local, por ejemplo:

```bash
cd ~
# git clone <repo> makeusermanual
cd ~/makeusermanual
```

Estructura esperada:

```text
makeusermanual/
  app/
  extension/
  native/
  install.sh
```

## 3. Cargar la extensión en Chrome

1. Abre `chrome://extensions` (o `brave://extensions`/Chromium equivalente).
2. Activa **Modo desarrollador**.
3. Haz clic en **Cargar descomprimida**.
4. Selecciona la carpeta de la extensión:
   - recomendada por el instalador: `~/.local/share/manual-maker/extension` (después de instalar), o
   - durante desarrollo: `~/makeusermanual/extension`.
5. Copia el **ID** de la extensión (32 letras, por ejemplo `apgoaiflfaiomfdbdplolfggngdmiilm`).

> Importante: el ID depende de la ruta desde la que se carga la extensión. Si cambias la carpeta, el ID cambia y debes volver a ejecutar el instalador.

## 4. Instalar el host nativo

Ejecuta el instalador con el ID real de la extensión:

```bash
bash ./install.sh <ID_EXTENSION> chrome
```

Ejemplo:

```bash
bash ./install.sh apgoaiflfaiomfdbdplolfggngdmiilm chrome
```

Para Chromium:

```bash
bash ./install.sh <ID_EXTENSION> chromium
```

El instalador (sin `sudo`) realiza:

- Copia la app a `~/.local/share/manual-maker/`.
- Crea el manifiesto de Native Messaging:
  - Chrome: `~/.config/google-chrome/NativeMessagingHosts/com.mimanual.bridge.json`
  - Chromium: `~/.config/chromium/NativeMessagingHosts/com.mimanual.bridge.json`
- Crea el lanzador de escritorio `~/.local/share/applications/manual-maker.desktop`.

## 5. Recargar y probar

1. Vuelve a `chrome://extensions` y pulsa **Recargar** (↻) en Manual Maker.
2. Si Chrome ya estaba abierto antes de instalar el manifiesto nativo, ciérralo completamente y ábrelo de nuevo.
3. Abre la pestaña web que quieres documentar (debe ser `http://`, `https://` o `file://`).
4. Haz clic en el icono de **Manual Maker**.
5. Elige el nombre del proyecto y selecciona la pestaña.
6. Se abrirá el **Side Panel**. Pulsa **Iniciar captura**.
7. Haz clic en la pestaña objetivo: cada clic guardará una captura con un círculo en el punto pulsado.

## 6. Configuración

En el Side Panel puedes ajustar:

- **Proyecto**: nombre de la carpeta dentro de `~/Manuales/`.
- **Color**: color del marcador.
- **Opacidad**: transparencia del relleno del círculo.
- **Diámetro**: tamaño del círculo (hasta 500 px).
- **Recorte**: si está activo, guarda solo un área rectangular centrada en el clic.
- **Ancho/Alto recorte**: tamaño del recorte en píxeles.

Pulsa **Guardar configuración** para aplicar los cambios.

## 7. Archivos generados

Por proyecto:

```text
~/Manuales/<proyecto>/
  001.png
  002.png
  steps.json
  manual.md
```

Estado y configuración local:

```text
~/.local/state/makeusermanual/
  config.json
  state.json
  debug.log
  manual.sock
```

## 8. App GTK (opcional)

La app de escritorio permite ver pasos, editar texto, eliminar/exportar y abrir la carpeta:

```bash
python3 ~/.local/share/manual-maker/app/manual_app.py
```

También queda instalada como acceso de escritorio: **Manual Maker**.

## 9. Solución de problemas

- **`Specified native messaging host not found`**
  - Verifica que ejecutaste `install.sh` con el ID correcto y el navegador correcto (`chrome` o `chromium`).
  - Cierra Chrome por completo y vuelve a abrirlo.
  - Comprueba que existe el manifiesto en `~/.config/google-chrome/NativeMessagingHosts/com.mimanual.bridge.json`.

- **No se genera ninguna captura**
  - Recarga la extensión (↻) y pulsa **Detener captura** / **Iniciar captura**.
  - Asegúrate de hacer clic dentro de la pestaña web seleccionada (no en el Side Panel ni en la UI de Chrome).
  - Revisa el log: `~/.local/state/makeusermanual/debug.log`.

- **La previsualización no cambia**
  - Cierra y vuelve a abrir el Side Panel, o recarga la extensión.

- **Cambió el ID de la extensión**
  - Vuelve a ejecutar:

    ```bash
    bash ./install.sh <NUEVO_ID> chrome
    ```

- **Permisos / ejecución**
  - No uses `sudo` para `install.sh`.
  - Si descargaste el proyecto manualmente, asegúrate de ejecutar con `bash ./install.sh ...`.

## 10. Desinstalación (manual)

```bash
rm -rf ~/.local/share/manual-maker
rm -f ~/.local/share/applications/manual-maker.desktop
rm -f ~/.config/google-chrome/NativeMessagingHosts/com.mimanual.bridge.json
rm -f ~/.config/chromium/NativeMessagingHosts/com.mimanual.bridge.json
```

Los manuales capturados en `~/Manuales/` no se borran.
