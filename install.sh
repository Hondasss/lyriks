#!/usr/bin/env bash
# Instala o Lyriks como link simbólico: editar os arquivos aqui já vale para a extensão.
set -euo pipefail

UUID="lyriks@guilhermehonda"
SRC="$(cd "$(dirname "$0")" && pwd)/$UUID"
DEST="$HOME/.local/share/gnome-shell/extensions/$UUID"

glib-compile-schemas "$SRC/schemas"

mkdir -p "$(dirname "$DEST")"
if [ -e "$DEST" ] && [ ! -L "$DEST" ]; then
    echo "Já existe uma pasta (não-link) em $DEST. Remova-a e rode de novo."
    exit 1
fi
ln -sfn "$SRC" "$DEST"

echo "Instalado: $DEST -> $SRC"
if [ "${XDG_SESSION_TYPE:-}" = "wayland" ]; then
    echo "Sessão Wayland: saia e entre de novo na sessão, depois rode:"
else
    echo "Sessão X11: aperte Alt+F2, digite r e Enter, depois rode:"
fi
echo "  gnome-extensions enable $UUID"
