#!/bin/bash
# Xplorio4Linux aktualisieren: neueste Fassung von GitHub laden, entpacken und mit install.sh --update einsetzen
# (Xplorio wird dabei beendet und wieder gestartet; startet die neue Fassung nicht, läuft die bisherige weiter).
# Einstellungen, Musik und Daten bleiben.
#   bash xplorio-update.sh            (Zweig main)
#   bash xplorio-update.sh <zweig>
# Auch der Knopf "Jetzt aktualisieren" in den Einstellungen (Karte "Xplorio aktualisieren") startet dieses Skript,
# als eigener Dienst (systemd-run --user), damit es das Beenden von Xplorio übersteht.
# Welche Fassung installiert ist, steht danach in ~/.local/share/xplorio/update.json.
BRANCH="${1:-main}"
REPO="${XPLORIO_REPO:-Celindir69/xplorio}"
BASE="${XPLORIO_SUPPORT:-${XPLORIO_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/xplorio}}"
STATE="${XPLORIO_UPDATE_STATE:-$BASE/update.json}"
[ -n "${XPLORIO_UPDATE_LOG:-}" ] && exec >>"$XPLORIO_UPDATE_LOG" 2>&1
URL="${XPLORIO_ZIP_URL:-https://github.com/$REPO/archive/refs/heads/$BRANCH.zip}"   # tests: another place
TMP=$(mktemp -d "${TMPDIR:-/tmp}/xplorio-update.XXXXXX") || exit 1
OLD_SHA=$(sed -n 's/.*"sha":"\([0-9a-f]*\)".*/\1/p' "$STATE" 2>/dev/null | head -1)
STEP=download
SHA=

log() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*"; }
state() {   # ok sha error
  mkdir -p "$(dirname "$STATE")"
  printf '{"sha":"%s","branch":"%s","at":"%s","ok":%s,"error":"%s"}\n' "$2" "$BRANCH" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$3" >"$STATE.neu" &&
    mv "$STATE.neu" "$STATE"
}
finish() {
  local code=$?
  if [ $code -ne 0 ]; then
    log "Aktualisierung abgebrochen (Schritt: $STEP)."
    state false "$OLD_SHA" "$STEP"
    # whatever happened: Xplorio should run afterwards
    SC="${XPLORIO_SYSTEMCTL:-systemctl}"   # without systemd: xplorio-svc.sh (from the services' settings)
    command -v "$SC" >/dev/null || SC="$BASE/app/tools/linux/xplorio-svc.sh"
    "$SC" --user start xplorio.target xplorio-mpd.service xplorio-tags.service xplorio-web.service >/dev/null 2>&1
  fi
  [ -n "$TMP" ] && [ -d "$TMP" ] && rm -rf "$TMP"
}
trap finish EXIT
set -e

log "Update gestartet (Zweig $BRANCH)"
log "Lade $URL"
if command -v curl >/dev/null; then curl -fsSL -o "$TMP/xplorio.zip" "$URL"; else wget -q -O "$TMP/xplorio.zip" "$URL"; fi
STEP=unzip
if command -v unzip >/dev/null; then
  SHA=$(unzip -z "$TMP/xplorio.zip" 2>/dev/null | grep -Eo '^[0-9a-f]{40}$' | head -1 || true)
  unzip -q "$TMP/xplorio.zip" -d "$TMP/x"
else
  SHA=$(python3 -c 'import sys,zipfile; print(zipfile.ZipFile(sys.argv[1]).comment.decode("ascii","ignore").strip())' "$TMP/xplorio.zip" 2>/dev/null | grep -Eo '^[0-9a-f]{40}$' | head -1 || true)
  python3 -m zipfile -e "$TMP/xplorio.zip" "$TMP/x"
fi
# BusyBox unzip (Alpine) has no -z: the commit from the archive's comment through Python
[ -z "$SHA" ] && command -v python3 >/dev/null && SHA=$(python3 -c 'import sys,zipfile; print(zipfile.ZipFile(sys.argv[1]).comment.decode("ascii","ignore").strip())' "$TMP/xplorio.zip" 2>/dev/null | grep -Eo '^[0-9a-f]{40}$' | head -1 || true)
DIR=$(find "$TMP/x" -mindepth 1 -maxdepth 1 -type d | head -1)
[ -f "$DIR/tools/linux/install.sh" ] || { log "install.sh nicht im Zip gefunden."; exit 1; }

STEP=install
log "Setze die neue Fassung ein, Xplorio startet neu …"
bash "$DIR/tools/linux/install.sh" --update "$DIR"
state true "$SHA" ""
log "Fertig${SHA:+: ${SHA:0:7}}."
