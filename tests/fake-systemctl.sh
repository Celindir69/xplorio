#!/bin/bash
# stand-in for "systemctl --user": starts the units of XPLORIO_UNITS as background processes (pid files in FAKE_RUN)
[ "$1" = --user ] && shift
[ "$1" = --no-block ] && shift
echo "systemctl $*" >>"$FAKE_RUN/calls.log"
cmd="$1"; shift
start() {
  local u="$1" f="$XPLORIO_UNITS/$1"
  [ -f "$f" ] || return 0
  [ -f "$FAKE_RUN/$u.pid" ] && kill -0 "$(cat "$FAKE_RUN/$u.pid")" 2>/dev/null && return 0
  local wd exe out
  wd=$(sed -n 's/^WorkingDirectory=//p' "$f"); exe=$(sed -n 's/^ExecStart=//p' "$f"); out=$(sed -n 's/^StandardOutput=append://p' "$f")
  [ -z "$exe" ] && return 0
  ( cd "${wd:-/}" && while IFS= read -r l; do export "${l#Environment=}"; done < <(grep '^Environment=' "$f") && eval "exec $exe" >>"${out:-/dev/null}" 2>&1 ) &
  echo $! >"$FAKE_RUN/$u.pid"
}
stop() { local p="$FAKE_RUN/$1.pid"; [ -f "$p" ] && { kill "$(cat "$p")" 2>/dev/null; rm -f "$p"; sleep 0.3; }; return 0; }
# xplorio.target stands for its three services (they are PartOf it)
units() { for u in "$@"; do case "$u" in xplorio.target) echo xplorio-mpd.service xplorio-tags.service xplorio-web.service ;; *.target) ;; *.service) echo "$u" ;; *) echo "$u.service" ;; esac; done | tr ' ' '\n' | awk 'NF && !seen[$0]++'; }
case "$cmd" in
  restart) for u in $(units "$@"); do stop "$u"; start "$u"; done ;;
  start) for u in $(units "$@"); do start "$u"; done ;;
  stop|disable) [ "$1" = --now ] && shift; for u in $(units "$@"); do stop "$u"; done ;;
  is-enabled|is-active) exit 1 ;;
  show) for u in "$@"; do case "$u" in -p|Id*) continue ;; esac; [ "$u" = -p ] && continue
          a=inactive; [ -f "$FAKE_RUN/$u.pid" ] && kill -0 "$(cat "$FAKE_RUN/$u.pid")" 2>/dev/null && a=active
          printf 'Id=%s\nLoadState=loaded\nActiveState=%s\nSubState=running\nActiveEnterTimestampMonotonic=0\n\n' "$u" "$a"; done ;;
esac
exit 0
