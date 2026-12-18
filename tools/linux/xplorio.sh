#!/bin/bash
# Xplorio4Linux im Alltag (install.sh legt dafür den Befehl "xplorio" an und das Desktop-Symbol ruft "xplorio open" auf):
#   xplorio open      startet Xplorio, falls es nicht läuft, und öffnet es im Browser
#   xplorio start     startet MPD, Tag-Dienst und Webserver
#   xplorio stop      beendet alle drei
#   xplorio restart   startet alle drei neu
#   xplorio status    zeigt, was läuft
#   xplorio update    holt die neueste Fassung von GitHub (wie der Knopf in den Einstellungen)
#   xplorio uninstall entfernt Programm und Dienste (Musik, Einstellungen und Verlauf bleiben)
SELF="$(readlink -f "$0")"
HERE="$(dirname "$SELF")"
APP="$(cd "$HERE/../.." && pwd)"
SC="${XPLORIO_SYSTEMCTL:-systemctl}"
# without systemd (Alpine with OpenRC …): the stand-in xplorio-svc.sh
[ -z "${XPLORIO_SYSTEMCTL:-}" ] && { ! command -v systemctl >/dev/null || [ ! -d /run/systemd/system ]; } && SC="$HERE/xplorio-svc.sh"
WEB_PORT=4040
up() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
waitUp() { local i=0; while [ $i -lt $(($2 * 2)) ]; do up "$1" && return 0; sleep 0.5; i=$((i + 1)); done; return 1; }
note() {   # a message on the desktop when there is one (the icon has no terminal), else in the terminal
  if [ ! -t 1 ] && command -v notify-send >/dev/null; then notify-send -i "$APP/web/icons/icon-512.png" Xplorio "$1" 2>/dev/null || echo "$1"
  else echo "$1"; fi
}

case "${1:-open}" in
  open)
    if ! up "$WEB_PORT"; then
      $SC --user start xplorio.target
      waitUp "$WEB_PORT" 30 || { note "Xplorio startet nicht. Den Grund zeigen die Dateien in ~/.local/share/xplorio/logs"; exit 1; }
    fi
    xdg-open "http://localhost:$WEB_PORT/" >/dev/null 2>&1 &
    ;;
  start)   $SC --user start xplorio.target && waitUp "$WEB_PORT" 30 && echo "Xplorio läuft: http://localhost:$WEB_PORT/" ;;
  stop)    $SC --user stop xplorio.target && note "Xplorio ist beendet." ;;
  restart) $SC --user restart xplorio.target && waitUp "$WEB_PORT" 30 && echo "Xplorio läuft wieder." ;;
  status)
    for u in xplorio-mpd xplorio-tags xplorio-web; do
      printf '%-14s %s\n' "$u" "$($SC --user is-active "$u.service" 2>/dev/null)"
    done ;;
  update)    exec bash "$HERE/xplorio-update.sh" "${2:-main}" ;;
  uninstall) exec bash "$HERE/install.sh" --uninstall ;;
  *) sed -n '2,9p' "$SELF"; exit 2 ;;
esac
