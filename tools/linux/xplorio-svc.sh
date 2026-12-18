#!/bin/bash
# Xplorio4Linux ohne systemd (Alpine Linux mit OpenRC, Void, Devuan, Gentoo …): ein kleiner Ersatz für "systemctl --user".
# Er liest dieselben Unit-Dateien, die install.sh schreibt (in XPLORIO_UNITS), und startet jede als Hintergrundprozess in
# einer eigenen Prozessgruppe (setsid), die bei einem Absturz nach 3 s neu startet (wie Restart=on-failure).
# install.sh, xplorio.sh, xplorio-update.sh und der Tag-Dienst (XPLORIO_SYSTEMCTL) rufen ihn statt systemctl auf.
#   xplorio-svc.sh [--user] [--no-block] start|stop|restart <unit …>   (xplorio.target = alle drei)
#   xplorio-svc.sh [--user] show -p … <unit …>                       (für die Seite System)
#   xplorio-svc.sh [--user] is-active <unit>
# --no-block: läuft abgelöst weiter (der Tag-Dienst startet sich damit selbst neu oder beendet Xplorio).
# Wo: Unit-Dateien in XPLORIO_UNITS (Standard ~/.local/share/xplorio/dienste), PID-Dateien in XPLORIO_RUN (…/run).
BASE="${XPLORIO_SUPPORT:-${XPLORIO_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/xplorio}}"
UNITS="${XPLORIO_UNITS:-$BASE/dienste}"
RUN="${XPLORIO_SVC_RUN:-$BASE/run}"
SELF="$(readlink -f "$0" 2>/dev/null || echo "$0")"
[ "${1:-}" = --user ] && shift
if [ "${1:-}" = --no-block ]; then
  shift
  setsid bash "$SELF" "$@" </dev/null >/dev/null 2>&1 &
  exit 0
fi
cmd="${1:-}"; shift 2>/dev/null
mkdir -p "$RUN" 2>/dev/null

# xplorio.target stands for its three services; names with or without ".service"
units() {
  local u
  for u in "$@"; do
    case "$u" in
      xplorio.target) printf '%s\n' xplorio-mpd.service xplorio-tags.service xplorio-web.service ;;
      -*|*.target|*.socket) ;;
      *.service) printf '%s\n' "$u" ;;
      *) printf '%s\n' "$u.service" ;;
    esac
  done | awk 'NF && !seen[$0]++'
}
pidOf() { local p; p=$(cat "$RUN/$1.pid" 2>/dev/null) && [ -n "$p" ] && kill -0 "$p" 2>/dev/null && echo "$p"; }
uptimeUs() { awk '{printf "%d", $1 * 1000000}' /proc/uptime 2>/dev/null || echo 0; }

start() {
  local u="$1" f="$UNITS/$1"
  [ -f "$f" ] || return 0
  [ -n "$(pidOf "$u")" ] && return 0
  local wd exe out nice
  wd=$(sed -n 's/^WorkingDirectory=//p' "$f" | head -1)
  exe=$(sed -n 's/^ExecStart=//p' "$f" | head -1)
  out=$(sed -n 's/^StandardOutput=append://p' "$f" | head -1)
  nice=$(sed -n 's/^Nice=//p' "$f" | head -1)
  [ -z "$exe" ] && return 0
  # its own process group (setsid): "stop" ends the loop and whatever the program started
  UNIT_FILE="$f" WD="${wd:-/}" EXE="$exe" NICE="${nice:-0}" setsid bash -c '
    cd "$WD" || exit 1
    while IFS= read -r l; do export "${l#Environment=}"; done < <(grep "^Environment=" "$UNIT_FILE")
    while :; do
      eval "nice -n $NICE $EXE"
      code=$?
      [ $code -eq 0 ] && exit 0
      echo "$(date): beendet mit Code $code, neuer Start in 3 s" >&2
      sleep 3
    done' </dev/null >>"${out:-/dev/null}" 2>&1 &
  echo $! >"$RUN/$u.pid"
  uptimeUs >"$RUN/$u.since"
}
stop() {
  local u="$1" p i
  p=$(pidOf "$u") || { rm -f "$RUN/$u.pid" "$RUN/$u.since"; return 0; }
  kill -TERM -- "-$p" 2>/dev/null || kill -TERM "$p" 2>/dev/null
  i=0
  while kill -0 "$p" 2>/dev/null && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
  kill -0 "$p" 2>/dev/null && { kill -KILL -- "-$p" 2>/dev/null || kill -KILL "$p" 2>/dev/null; }
  rm -f "$RUN/$u.pid" "$RUN/$u.since"
  return 0
}

case "$cmd" in
  start)   for u in $(units "$@"); do start "$u"; done ;;
  stop)    for u in $(units "$@"); do stop "$u"; done ;;
  restart) for u in $(units "$@"); do stop "$u"; start "$u"; done ;;
  disable) [ "${1:-}" = --now ] && { shift; for u in $(units "$@"); do stop "$u"; done; } ;;
  is-active)
    for u in $(units "$@"); do [ -n "$(pidOf "$u")" ] || { echo inactive; exit 3; }; done
    echo active ;;
  is-enabled) exit 1 ;;   # no system MPD as a user service of this
  show)
    for u in "$@"; do
      case "$u" in -p|Id,*|-*) continue ;; esac
      u=$(units "$u")
      a=inactive; s=dead; m=0
      [ -n "$(pidOf "$u")" ] && { a=active; s=running; m=$(cat "$RUN/$u.since" 2>/dev/null || echo 0); }
      [ -f "$UNITS/$u" ] && l=loaded || l=not-found
      printf 'Id=%s\nLoadState=%s\nActiveState=%s\nSubState=%s\nActiveEnterTimestampMonotonic=%s\n\n' "$u" "$l" "$a" "$s" "$m"
    done ;;
  daemon-reload|enable|"") ;;
  *) echo "xplorio-svc.sh: unbekannt: $cmd" >&2; exit 2 ;;
esac
exit 0
