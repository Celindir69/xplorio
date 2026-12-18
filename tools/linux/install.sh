#!/bin/bash
# Xplorio4Linux: installs Xplorio on a Linux computer (Debian, Ubuntu, Raspberry Pi OS, Fedora, Arch, openSUSE, Alpine …)
# without Volumio. Once, as the normal user (not root):
#   wget -O xplorio-linux.sh https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/linux/install.sh
#   bash xplorio-linux.sh
# It loads Xplorio from GitHub (Zip), installs what is missing (MPD, mpc, Node.js, Python; asks first, uses sudo),
# sets up MPD, the tag service and the web server as systemd services of the user (they start with the computer); without
# systemd (Alpine with OpenRC and others) xplorio-svc.sh starts them instead, at boot through /etc/local.d. It opens nothing else: everything after that is done on the settings page (gear -> settings) in the browser.
# Options:
#   --branch <name>   other branch on GitHub (default: main)
#   --music <folder>  music folder (else asked; empty = later on the settings page)
#   --yes             no questions (missing programs are installed, the system's own MPD is switched off)
#   --update <dir>    used by xplorio-update.sh: takes the files from <dir>, no questions; on an error the version
#                     before stays and is started again (exit code 1)
#   --uninstall       stops and removes the services and the program (music, settings and data stay)
#   --automount       only sets up mounting USB sticks by themselves under the place USB (Alpine and others without
#                     systemd and without a desktop: mdev or udev rule, xplorio-usbmount.sh), then ends
#   --power           only allows "Ausschalten" and "Neustart" of the computer on the System page (sudo/doas rule), then ends
# Where: ~/.local/share/xplorio (XPLORIO_HOME): app/ (the program), mpd/ (mpd.conf, library), daten/ (history, ratings,
# analysis), musik/ (links to the music folders), logs/, config.local.js, xplorio.conf, update.json.
set -u
BRANCH=main; MUSIC=""; YES=""; UPDATE=""; UNINSTALL=""; MUSIC_SET=""; POWER_ONLY=""; AUTOMOUNT_ONLY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --branch) BRANCH="${2:-main}"; shift ;;
    --music) MUSIC="${2:-}"; MUSIC_SET=1; shift ;;
    --yes|-y) YES=1 ;;
    --update) UPDATE="${2:-}"; YES=1; shift ;;
    --uninstall) UNINSTALL=1 ;;
    --power) POWER_ONLY=1 ;;
    --automount) AUTOMOUNT_ONLY=1 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Unbekannte Option: $1" >&2; exit 2 ;;
  esac
  shift
done
REPO="${XPLORIO_REPO:-Celindir69/xplorio}"
BASE="${XPLORIO_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/xplorio}"
APP="$BASE/app"
# systemd or, without it (Alpine with OpenRC, Void, Devuan …), tools/linux/xplorio-svc.sh with the same unit files
INIT="${XPLORIO_INIT:-}"
[ -z "$INIT" ] && { command -v systemctl >/dev/null && [ -d /run/systemd/system ] && INIT=systemd || INIT=plain; }
if [ "$INIT" = systemd ]; then UNITS="${XPLORIO_UNITS:-${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user}"
else UNITS="${XPLORIO_UNITS:-$BASE/dienste}"; fi
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
BIN_DIR="$HOME/.local/bin"
desktopDir() { local d; d=$(xdg-user-dir DESKTOP 2>/dev/null); [ -n "$d" ] && [ "$d" != "$HOME" ] && [ -d "$d" ] && echo "$d"; }
WEB_PORT=4040; TAGS_PORT=8766
ME="${USER:-$(id -un)}"
SC="${XPLORIO_SYSTEMCTL:-systemctl}"          # tests: a stand-in
SVC="$APP/tools/linux/xplorio-svc.sh"
# without systemd: the stand-in of the installed program (none yet: nothing runs)
[ "$INIT" = plain ] && [ -z "${XPLORIO_SYSTEMCTL:-}" ] && SC=svc
svc() { [ -f "$SVC" ] || return 0; XPLORIO_SUPPORT="$BASE" XPLORIO_UNITS="$UNITS" bash "$SVC" "$@"; }
# sudo, or doas (Alpine)
SUDO=sudo; command -v sudo >/dev/null || { command -v doas >/dev/null && SUDO=doas; }
say() { printf '%s\n' "$*"; }
fail() { say ""; say "Fehler: $*" >&2; exit 1; }
up() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
waitUp() { local i=0; while [ $i -lt $(($2 * 2)) ]; do up "$1" && return 0; sleep 0.5; i=$((i + 1)); done; return 1; }
ask() {   # question, default (j/n) -> 0 for yes
  [ -n "$YES" ] && return 0
  local a; printf '%s ' "$1"; read -r a </dev/tty || a=""
  [ -z "$a" ] && a="$2"
  case "$a" in [jJyY]*) return 0 ;; *) return 1 ;; esac
}

[ "$(uname -s)" = Linux ] || fail "Dieses Skript ist für Linux. Für den Mac: tools/mac/install.sh, für Windows: tools/win/xplorio-start.bat"
[ "$(id -u)" -ne 0 ] || [ -n "${XPLORIO_ALLOW_ROOT:-}" ] || fail "Bitte als normaler Benutzer starten, nicht mit sudo oder als root (das Skript fragt selbst nach sudo, wenn es etwas installieren muss)."

# ---------- switching the computer off from the System page: a rule for exactly poweroff and reboot ----------
power_bin() { local b; for b in "/sbin/$1" "/usr/sbin/$1"; do [ -x "$b" ] && { echo "$b"; return; }; done; echo "/sbin/$1"; }
setup_power() {
  local off reb f
  off=$(power_bin poweroff); reb=$(power_bin reboot)
  if command -v sudo >/dev/null; then
    f=/etc/sudoers.d/xplorio-power
    printf '# Xplorio4Linux: System page may switch the computer off or restart it (install.sh --power)\n%s ALL=(root) NOPASSWD: %s, %s\n' "$ME" "$off" "$reb" >"$TMP/power"
    command -v visudo >/dev/null && ! visudo -cf "$TMP/power" >/dev/null 2>&1 && { say "Hinweis: sudo-Regel ungültig, nicht eingerichtet."; return 1; }
    sudo sh -c "cp '$TMP/power' '$f' && chmod 440 '$f'" && say "Ausschalten und Neustart auf der Seite System sind erlaubt ($f)." && return 0
  elif command -v doas >/dev/null; then
    f=/etc/doas.d/xplorio-power.conf
    printf '# Xplorio4Linux: System page may switch the computer off or restart it (install.sh --power)\npermit nopass %s as root cmd %s\npermit nopass %s as root cmd %s\n' "$ME" "$off" "$ME" "$reb" >"$TMP/power"
    doas sh -c "mkdir -p /etc/doas.d && cp '$TMP/power' '$f' && chmod 400 '$f'" && say "Ausschalten und Neustart auf der Seite System sind erlaubt ($f)." && return 0
  fi
  say "Hinweis: Ausschalten von der Seite System ließ sich nicht einrichten (weder sudo noch doas)."
  return 1
}
# ---------- USB sticks mounted by themselves (no desktop, no systemd): under musik/USB/<label>, each a drive ----------
setup_automount() {
  local src="$1" usb="$BASE/musik/USB" port rule
  [ -f "$src" ] || { say "xplorio-usbmount.sh fehlt."; return 1; }
  if [ "$INIT" = systemd ]; then
    say "Hinweis: Mit systemd hängen Desktops USB-Sticks selbst ein (udisks); diese Regel ist für Systeme ohne systemd."
    return 1
  fi
  if [ -L "$usb" ]; then
    say "Der Platz USB ist schon ein Musikordner ($(readlink "$usb")). Erst in den Einstellungen unter Musikordner entfernen, dann:"
    say "  bash $APP/tools/linux/install.sh --automount"
    return 1
  fi
  mkdir -p "$usb" || return 1
  port=$(sed -n 's/^MPD_PORT="\{0,1\}\([0-9]*\)"\{0,1\}$/\1/p' "$BASE/xplorio.conf" 2>/dev/null | head -1)
  printf '# Xplorio4Linux: USB sticks mounted by themselves (install.sh --automount)\nXUSER="%s"\nXUID="%s"\nXGID="%s"\nMOUNT_BASE="%s"\nMPD_PORT="%s"\n' \
    "$ME" "$(id -u)" "$(id -g)" "$usb" "${port:-6600}" >"$TMP/usbmount.conf"
  rule='ACTION=="add|remove", SUBSYSTEM=="block", KERNEL=="sd[a-z]*[0-9]", ENV{ID_BUS}=="usb", RUN+="/usr/local/sbin/xplorio-usbmount %k"'
  $SUDO sh -c "
    mkdir -p /usr/local/sbin &&                                     # not there on Alpine; BusyBox install does not make it
    install -m 755 '$src' /usr/local/sbin/xplorio-usbmount &&
    install -m 644 '$TMP/usbmount.conf' /etc/xplorio-usbmount.conf || exit 1
    if [ -f /etc/mdev.conf ] && ! grep -q xplorio-usbmount /etc/mdev.conf; then
      { echo '# Xplorio4Linux: USB sticks (- = the rules below still apply)'; echo '-sd[a-z][0-9]* root:disk 0660 */usr/local/sbin/xplorio-usbmount'; cat /etc/mdev.conf; } >/etc/mdev.conf.xplorio &&
        mv /etc/mdev.conf.xplorio /etc/mdev.conf
    fi
    if [ -d /etc/udev ]; then mkdir -p /etc/udev/rules.d && echo '$rule' >/etc/udev/rules.d/99-xplorio-usb.rules
      command -v udevadm >/dev/null && udevadm control --reload >/dev/null 2>&1; fi
    exit 0" || { say "Hinweis: Automatisches Einhängen ließ sich nicht einrichten."; return 1; }
  say "USB-Sticks werden ab jetzt automatisch eingehängt: $usb/<Name des Sticks>. Schon steckende Sticks einmal abziehen und neu einstecken."
}
if [ -n "$AUTOMOUNT_ONLY" ]; then
  TMP=$(mktemp -d "${TMPDIR:-/tmp}/xplorio-usb.XXXXXX") || fail "kein temporärer Ordner"
  trap 'rm -rf "$TMP"' EXIT
  [ -f "$BASE/xplorio.conf" ] || fail "Xplorio ist noch nicht installiert."
  H="$(cd "$(dirname "$0")" 2>/dev/null && pwd)"
  S="$H/xplorio-usbmount.sh"; [ -f "$S" ] || S="$APP/tools/linux/xplorio-usbmount.sh"
  setup_automount "$S"; exit $?
fi
if [ -n "$POWER_ONLY" ]; then
  TMP=$(mktemp -d "${TMPDIR:-/tmp}/xplorio-power.XXXXXX") || fail "kein temporärer Ordner"
  trap 'rm -rf "$TMP"' EXIT
  setup_power; exit $?
fi

# ---------- remove ----------
if [ -n "$UNINSTALL" ]; then
  $SC --user disable --now xplorio.target xplorio-web.service xplorio-tags.service xplorio-mpd.service >/dev/null 2>&1
  rm -f "$UNITS"/xplorio.target "$UNITS"/xplorio-mpd.service "$UNITS"/xplorio-tags.service "$UNITS"/xplorio-web.service "$APPS_DIR/xplorio.desktop"
  [ -L "$BIN_DIR/xplorio" ] && rm -f "$BIN_DIR/xplorio"
  D=$(desktopDir); [ -n "$D" ] && rm -f "$D/xplorio.desktop"
  $SC --user daemon-reload >/dev/null 2>&1
  rm -rf "$APP" "$APP.alt" "$APP.neu"
  [ -f /etc/local.d/xplorio.start ] && say "Start mit dem Rechner abschalten: $SUDO rm /etc/local.d/xplorio.start"
  [ -f /etc/sudoers.d/xplorio-power ] && say "Erlaubnis zum Ausschalten entfernen: sudo rm /etc/sudoers.d/xplorio-power"
  [ -f /etc/xplorio-usbmount.conf ] && say "Automatisches Einhängen abschalten: $SUDO rm /etc/xplorio-usbmount.conf /usr/local/sbin/xplorio-usbmount /etc/udev/rules.d/99-xplorio-usb.rules (und die Zeile xplorio-usbmount in /etc/mdev.conf)"
  [ -f /etc/doas.d/xplorio-power.conf ] && say "Erlaubnis zum Ausschalten entfernen: doas rm /etc/doas.d/xplorio-power.conf"
  say "Xplorio ist entfernt. Einstellungen, Bibliothek und Verlauf liegen weiter in $BASE (von Hand löschen, wenn sie weg sollen)."
  exit 0
fi

[ "$INIT" = plain ] && { command -v setsid >/dev/null || fail "setsid fehlt (Paket util-linux oder busybox)."; }
# the sound card (/dev/snd) only for the group "audio" (Alpine, Void …; distributions with systemd give it to the logged in user)
[ "$INIT" = plain ] && [ -d /dev/snd ] && ! id -nG "$ME" 2>/dev/null | grep -qw audio &&
  say "Hinweis: $ME ist nicht in der Gruppe audio, MPD hört man dann nicht. Einmal: $SUDO addgroup $ME audio (oder usermod -aG audio $ME), dann neu anmelden."

# ---------- programs ----------
PM=""
for p in apt-get dnf pacman zypper apk; do command -v $p >/dev/null && { PM=$p; break; }; done
pkgs() {   # the package names of this distribution for: mpd mpc node python ffmpeg unzip
  case "$PM" in
    apt-get) echo "mpd mpc nodejs python3 ffmpeg unzip" ;;
    dnf)     echo "mpd mpc nodejs python3 ffmpeg-free unzip" ;;
    pacman)  echo "mpd mpc nodejs python ffmpeg unzip" ;;
    zypper)  echo "mpd mpclient nodejs python3 ffmpeg unzip" ;;
    apk)     echo "mpd mpc nodejs python3 ffmpeg unzip" ;;
  esac
}
install_cmd() {
  case "$PM" in
    apt-get) echo "$SUDO apt-get update && $SUDO apt-get install -y $*" ;;
    dnf)     echo "$SUDO dnf install -y $*" ;;
    pacman)  echo "$SUDO pacman -S --needed --noconfirm $*" ;;
    zypper)  echo "$SUDO zypper install -y $*" ;;
    apk)     echo "$SUDO apk add $*" ;;   # mpd, mpc and ffmpeg are in "community" (/etc/apk/repositories)
  esac
}
nodeOk() { command -v node >/dev/null && [ "$(node -e 'process.stdout.write(String(process.versions.node.split(".")[0]))' 2>/dev/null || echo 0)" -ge 18 ]; }
need_list() {
  local n=() names; read -r -a names <<<"$(pkgs)"
  command -v mpd >/dev/null || n+=("${names[0]:-mpd}")
  command -v mpc >/dev/null || n+=("${names[1]:-mpc}")
  command -v node >/dev/null || n+=("${names[2]:-nodejs}")
  command -v python3 >/dev/null || n+=("${names[3]:-python3}")
  command -v ffmpeg >/dev/null || n+=("${names[4]:-ffmpeg}")
  { command -v unzip >/dev/null || command -v python3 >/dev/null; } || n+=("${names[5]:-unzip}")
  echo "${n[*]:-}"
}
MISSING=$(need_list)
if [ -n "$MISSING" ] && [ -z "$UPDATE" ]; then
  say "Es fehlen: $MISSING"
  if [ -n "$PM" ]; then
    CMD=$(install_cmd $MISSING)
    say "Installieren mit: $CMD"
    if ask "Jetzt installieren? ($SUDO fragt nach deinem Passwort) [J/n]" j; then
      bash -c "$CMD" || say "Die Installation hat nicht geklappt, bitte von Hand nachholen."
      [ "$PM" = apk ] && ! command -v mpd >/dev/null && say "Alpine: mpd, mpc und ffmpeg liegen in \"community\". In /etc/apk/repositories die Zeile mit /community freischalten (# entfernen), dann: $SUDO apk update"
    fi
  else
    say "Bitte mit der Paketverwaltung deiner Distribution installieren."
  fi
fi
command -v mpd >/dev/null || fail "mpd fehlt."
command -v node >/dev/null || fail "Node.js fehlt."
nodeOk || fail "Node.js $(node -v) ist zu alt, Xplorio braucht 18 oder neuer (z. B. von https://nodejs.org oder https://github.com/nodesource/distributions)."
command -v python3 >/dev/null || say "Hinweis: python3 fehlt, Tag-Editor und Cover aus den Dateien gehen dann nicht."
command -v mpc >/dev/null || say "Hinweis: mpc fehlt, einige Funktionen (Bibliothek neu einlesen) gehen dann nicht."
command -v ffmpeg >/dev/null || say "Hinweis: ffmpeg fehlt, TIDAL spielt dann nur AAC."

# ---------- Xplorio itself: from --update, from the folder around this script, or from GitHub ----------
TMP=$(mktemp -d "${TMPDIR:-/tmp}/xplorio-install.XXXXXX") || fail "kein temporärer Ordner"
trap 'rm -rf "$TMP"' EXIT
SHA=""
HERE="$(cd "$(dirname "$0")" 2>/dev/null && pwd)"
if [ -n "$UPDATE" ]; then SRC="$UPDATE"
elif [ -f "$HERE/../../xplorio.html" ] && [ -d "$HERE/../../tags" ] && [ "$(cd "$HERE/../.." && pwd)" != "$APP" ]; then SRC="$(cd "$HERE/../.." && pwd)"
else
  URL="${XPLORIO_ZIP_URL:-https://github.com/$REPO/archive/refs/heads/$BRANCH.zip}"   # tests: another place
  say "Lade Xplorio ($BRANCH) von GitHub …"
  if command -v curl >/dev/null; then curl -fsSL -o "$TMP/x.zip" "$URL" || fail "Download fehlgeschlagen: $URL"
  else wget -q -O "$TMP/x.zip" "$URL" || fail "Download fehlgeschlagen: $URL"; fi
  if command -v unzip >/dev/null; then
    SHA=$(unzip -z "$TMP/x.zip" 2>/dev/null | grep -Eo '^[0-9a-f]{40}$' | head -1 || true)
    unzip -q "$TMP/x.zip" -d "$TMP/x" || fail "Entpacken fehlgeschlagen"
  else
    SHA=$(python3 -c 'import sys,zipfile; print(zipfile.ZipFile(sys.argv[1]).comment.decode("ascii","ignore").strip())' "$TMP/x.zip" 2>/dev/null | grep -Eo '^[0-9a-f]{40}$' | head -1 || true)
    python3 -m zipfile -e "$TMP/x.zip" "$TMP/x" || fail "Entpacken fehlgeschlagen"
  fi
  # BusyBox unzip (Alpine) has no -z: the commit from the archive's comment through Python
  [ -z "$SHA" ] && command -v python3 >/dev/null && SHA=$(python3 -c 'import sys,zipfile; print(zipfile.ZipFile(sys.argv[1]).comment.decode("ascii","ignore").strip())' "$TMP/x.zip" 2>/dev/null | grep -Eo '^[0-9a-f]{40}$' | head -1 || true)
  SRC=$(find "$TMP/x" -mindepth 1 -maxdepth 1 -type d | head -1)
fi
[ -f "$SRC/xplorio.html" ] && [ -f "$SRC/tags/tag-service.js" ] && [ -f "$SRC/tools/linux/install.sh" ] || fail "Das ist kein Xplorio-Ordner: $SRC"

mkdir -p "$BASE"/{mpd/playlists,daten,musik,logs,run} "$UNITS" || fail "Ordner $BASE lässt sich nicht anlegen"

# ---------- settings (only the first time) ----------
CONF="$BASE/xplorio.conf"; MPD_CONF="$BASE/mpd/mpd.conf"; CL="$BASE/config.local.js"
MPD_PORT=6600
[ -f "$CONF" ] && MPD_PORT=$(sed -n 's/^MPD_PORT="\{0,1\}\([0-9]*\)"\{0,1\}$/\1/p' "$CONF" | head -1)
MPD_PORT=${MPD_PORT:-6600}
if [ ! -f "$MPD_CONF" ]; then
  # an MPD of the system (package mpd) holds port 6600 and the sound card: offer to switch it off
  if [ "$INIT" = systemd ] && { $SC is-enabled mpd.service >/dev/null 2>&1 || $SC is-enabled mpd.socket >/dev/null 2>&1 || $SC is-active mpd.service >/dev/null 2>&1; }; then
    say "Das MPD des Systems läuft (Paket mpd). Es belegt Port 6600 und die Soundkarte; Xplorio bringt sein eigenes mit."
    if ask "Das MPD des Systems abschalten? (sudo) [J/n]" j; then
      sudo systemctl disable --now mpd.service mpd.socket >/dev/null 2>&1 || say "Ging nicht; Xplorio nimmt dann einen anderen Port."
      sleep 1
    fi
  elif [ "$INIT" = plain ] && command -v rc-service >/dev/null && rc-service -e mpd 2>/dev/null && { rc-service mpd status >/dev/null 2>&1 || rc-update show default 2>/dev/null | grep -qw mpd; }; then
    say "Das MPD des Systems läuft (OpenRC-Dienst mpd). Es belegt Port 6600 und die Soundkarte; Xplorio bringt sein eigenes mit."
    if ask "Das MPD des Systems abschalten? ($SUDO) [J/n]" j; then
      $SUDO sh -c 'rc-service mpd stop; rc-update del mpd default' >/dev/null 2>&1 || say "Ging nicht; Xplorio nimmt dann einen anderen Port."
      sleep 1
    fi
  fi
  while up "$MPD_PORT"; do MPD_PORT=$((MPD_PORT + 1)); done
  [ "$MPD_PORT" != 6600 ] && say "Port 6600 ist belegt, Xplorios MPD nimmt $MPD_PORT."
  # music folder: as a link musik/USB (the settings page adds more under INTERNAL, USB, NAS)
  if [ -z "$MUSIC_SET" ] && [ -z "$YES" ]; then
    DEF=""; for d in "$HOME/Musik" "$HOME/Music"; do [ -d "$d" ] && { DEF="$d"; break; }; done
    printf 'Wo liegt deine Musik? [%s] (leer lassen und Enter = %s) ' "${DEF:-später in den Einstellungen}" "${DEF:-später}"
    read -r MUSIC </dev/tty || MUSIC=""
    [ -z "$MUSIC" ] && MUSIC="$DEF"
  fi
  MUSIC="${MUSIC/#\~/$HOME}"; MUSIC="${MUSIC%/}"
  if [ -n "$MUSIC" ]; then
    if [ -d "$MUSIC" ]; then ln -sfn "$MUSIC" "$BASE/musik/USB"; NEW_LIBRARY=1
    else say "Den Ordner gibt es nicht: $MUSIC (später in den Einstellungen eintragen)"; fi
  fi
  # the system output: PulseAudio/PipeWire if this user has one, else ALSA's default device
  RUNDIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  # WSL (Linux in Windows 11) has no sound card of its own: the sound goes through WSLg's PulseAudio server to Windows
  if [ -S "$RUNDIR/pulse/native" ] || [ -S /mnt/wslg/PulseServer ]; then OUT='  type       "pulse"'; else OUT='  type       "alsa"'; fi
  cat >"$MPD_CONF" <<EOF
music_directory    "$BASE/musik"
db_file            "$BASE/mpd/db"
state_file         "$BASE/mpd/state"
sticker_file       "$BASE/mpd/sticker.sql"
playlist_directory "$BASE/mpd/playlists"
log_file           "$BASE/logs/mpd-eigen.log"
bind_to_address    "127.0.0.1"
port               "$MPD_PORT"
follow_outside_symlinks "yes"
follow_inside_symlinks  "yes"
zeroconf_enabled   "no"
audio_output {
$OUT
  name       "Systemausgabe"
  mixer_type "software"
}
audio_output {
  type       "fifo"
  name       "VU"
  path       "$BASE/mpd/vu.fifo"
  format     "44100:16:2"
  enabled    "no"
}
EOF
  # listening on the phone (headphones button): MPD's MP3 stream, only if this MPD has httpd and lame
  V=$(mpd --version 2>/dev/null)
  if printf '%s' "$V" | grep -qw httpd && printf '%s' "$V" | grep -qw lame; then
    SP=8000; while up "$SP"; do SP=$((SP + 1)); done
    printf 'audio_output {\n  type            "httpd"\n  name            "Mobile"\n  encoder         "lame"\n  bitrate         "192"\n  format          "44100:16:2"\n  port            "%s"\n  bind_to_address "127.0.0.1"\n  always_on       "yes"\n  tags            "yes"\n  enabled         "no"\n}\n' "$SP" >>"$MPD_CONF"
  fi
fi
if [ ! -f "$CONF" ]; then
  {
    echo "# Xplorio4Linux (written by tools/linux/install.sh)"
    printf 'SUPPORT="%s"\nMPD_CONF="%s"\nMPD_PORT="%s"\nMUSIC_ROOT="%s"\nTAGS_DATA="%s"\n' "$BASE" "$MPD_CONF" "$MPD_PORT" "$BASE/musik" "$BASE/daten"
  } >"$CONF"
fi
[ -f "$CL" ] || echo "/* own settings (see web/config.js); kept when Xplorio is updated */" >"$CL"
grep -q "PLAYER" "$CL" || echo "window.APP_CONFIG.PLAYER = 'mpd';" >>"$CL"
. "$CONF"

# ---------- the program: new files next to the old ones, swapped when they are complete ----------
if [ "$SRC" != "$APP" ]; then
  rm -rf "$APP.neu"
  mkdir -p "$APP.neu"
  cp -a "$SRC/." "$APP.neu/" || fail "Kopieren nach $APP.neu fehlgeschlagen"
  rm -rf "$APP.neu/web/config.local.js" "$APP.neu/.git"
  ln -s "$CL" "$APP.neu/web/config.local.js"
  chmod +x "$APP.neu/tools/linux/"*.sh 2>/dev/null
  $SC --user stop xplorio.target xplorio-web.service xplorio-tags.service xplorio-mpd.service >/dev/null 2>&1
  rm -rf "$APP.alt"
  [ -d "$APP" ] && mv "$APP" "$APP.alt"
  mv "$APP.neu" "$APP" || { [ -d "$APP.alt" ] && mv "$APP.alt" "$APP"; fail "Austauschen fehlgeschlagen"; }
fi

# ---------- systemd services of the user ----------
NODE=$(command -v node); MPD_BIN=$(command -v mpd)
# WSL: MPD reaches WSLg's PulseAudio server only when told where it is (the user's services do not get it otherwise)
PULSE_ENV=""
[ -S /mnt/wslg/PulseServer ] && [ ! -S "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/pulse/native" ] && PULSE_ENV="Environment=PULSE_SERVER=unix:/mnt/wslg/PulseServer"
PY=$(command -v python3 || echo python3)
ESS_PY="$BASE/essentia/bin/python"          # audio analysis: a venv with Essentia (settings page shows how)
ENVS="Environment=PATH=$(dirname "$NODE"):/usr/local/bin:/usr/bin:/bin
Environment=XPLORIO_LINUX=1
Environment=XPLORIO_PLAYER=mpd
Environment=XPLORIO_SUPPORT=$BASE
Environment=XPLORIO_RUN=$BASE/run
Environment=XPLORIO_LOG=$BASE/logs
Environment=XPLORIO_WEB_PORT=$WEB_PORT
Environment=XPLORIO_REPO=$REPO"
# without systemd: the System page, "quit" and the update go through xplorio-svc.sh
[ "$INIT" = plain ] && ENVS="$ENVS
Environment=XPLORIO_SYSTEMCTL=$SVC
Environment=XPLORIO_UNITS=$UNITS"
# MPD gives its output thread real-time priority (SCHED_FIFO 40) when the limits allow it: then nothing else delays the
# sound card. Only asked for when this user may (e.g. in the group "audio" with rtprio in /etc/security/limits.d),
# else systemd would refuse to start MPD
RT_LINE=""
RT_MAX=$(ulimit -Hr 2>/dev/null || echo 0)
if [ "$RT_MAX" = unlimited ] || { [ "$RT_MAX" -ge 40 ] 2>/dev/null; }; then RT_LINE="LimitRTPRIO=40"; fi
cat >"$UNITS/xplorio-mpd.service" <<EOF
[Unit]
Description=Xplorio: MPD
PartOf=xplorio.target
After=sound.target network.target

[Service]
ExecStart=$MPD_BIN "$MPD_CONF" --no-daemon
$PULSE_ENV
$RT_LINE
Restart=on-failure
RestartSec=3
StandardOutput=append:$BASE/logs/mpd.log
StandardError=append:$BASE/logs/mpd.log

[Install]
WantedBy=xplorio.target
EOF
cat >"$UNITS/xplorio-tags.service" <<EOF
[Unit]
Description=Xplorio: Tag-Dienst
PartOf=xplorio.target
After=xplorio-mpd.service
Wants=xplorio-mpd.service

[Service]
WorkingDirectory=$APP
ExecStart=$NODE tags/tag-service.js
$ENVS
Environment=XPLORIO_ROTEL=manage
Environment=XPLORIO_PYTHON=$ESS_PY
Environment=PYTHON=$PY
Environment=MPD_HOST=127.0.0.1
Environment=MPD_PORT=$MPD_PORT
Environment=MPD_CONF=$MPD_CONF
Environment=MPD_BIN=$MPD_BIN
Environment=MUSIC_ROOT=$MUSIC_ROOT
Environment=TAGS_DATA=$TAGS_DATA
Environment=HTTP_PORT=$TAGS_PORT
# below MPD: copying an import or reading tags never takes the processor or the disk from playback
Nice=5
IOSchedulingClass=best-effort
IOSchedulingPriority=7
Restart=on-failure
RestartSec=3
StandardOutput=append:$BASE/logs/tags.log
StandardError=append:$BASE/logs/tags.log

[Install]
WantedBy=xplorio.target
EOF
cat >"$UNITS/xplorio-web.service" <<EOF
[Unit]
Description=Xplorio: Webserver
PartOf=xplorio.target

[Service]
WorkingDirectory=$APP
ExecStart=$NODE server/xplorio-server.js
$ENVS
Environment=HTTP_PORT=$WEB_PORT
Restart=on-failure
RestartSec=3
StandardOutput=append:$BASE/logs/web.log
StandardError=append:$BASE/logs/web.log

[Install]
WantedBy=xplorio.target
EOF
cat >"$UNITS/xplorio.target" <<EOF
[Unit]
Description=Xplorio (MPD, Tag-Dienst, Webserver)
Wants=xplorio-mpd.service xplorio-tags.service xplorio-web.service

[Install]
WantedBy=default.target
EOF

# the command "xplorio" (start, stop, open …) and an icon in the menu and on the desktop: starts Xplorio if it is not
# running and opens it in the browser; right click -> "Xplorio beenden"
mkdir -p "$BIN_DIR" "$APPS_DIR"
ln -sfn "$APP/tools/linux/xplorio.sh" "$BIN_DIR/xplorio"
cat >"$APPS_DIR/xplorio.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Xplorio
Comment=Musik entdecken (MPD)
Exec=/bin/bash "$APP/tools/linux/xplorio.sh" open
Icon=$APP/web/icons/icon-512.png
Categories=AudioVideo;Audio;Player;
Terminal=false
Actions=stop;

[Desktop Action stop]
Name=Xplorio beenden
Exec=/bin/bash "$APP/tools/linux/xplorio.sh" stop
EOF
chmod +x "$APPS_DIR/xplorio.desktop"
D=$(desktopDir)
if [ -n "$D" ]; then
  cp "$APPS_DIR/xplorio.desktop" "$D/xplorio.desktop"; chmod +x "$D/xplorio.desktop"
  command -v gio >/dev/null && gio set "$D/xplorio.desktop" metadata::trusted true >/dev/null 2>&1   # GNOME: may be started
fi

say "Starte Xplorio …"
$SC --user daemon-reload
$SC --user enable xplorio-mpd.service xplorio-tags.service xplorio-web.service xplorio.target >/dev/null 2>&1
$SC --user restart xplorio.target
if ! waitUp "$WEB_PORT" 40 || ! waitUp "$TAGS_PORT" 40; then
  if [ -n "$UPDATE" ] && [ -d "$APP.alt" ]; then
    say "Die neue Fassung startet nicht, die bisherige wird wieder gestartet."
    $SC --user stop xplorio.target xplorio-web.service xplorio-tags.service >/dev/null 2>&1
    rm -rf "$APP.kaputt"; mv "$APP" "$APP.kaputt"; mv "$APP.alt" "$APP"
    $SC --user restart xplorio-mpd.service xplorio-tags.service xplorio-web.service
    exit 1
  fi
  fail "Xplorio antwortet nicht. Den Grund zeigen die Dateien in $BASE/logs (tags.log, web.log, mpd.log)."
fi
rm -rf "$APP.alt" "$APP.kaputt"
[ -n "${NEW_LIBRARY:-}" ] && command -v mpc >/dev/null && mpc -q -p "$MPD_PORT" update >/dev/null 2>&1
# installed version for the settings page ("Xplorio aktualisieren"); the update writes its own
if [ -n "$SHA" ]; then
  printf '{"sha":"%s","branch":"%s","at":"%s","ok":true,"error":""}\n' "$SHA" "$BRANCH" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$BASE/update.json"
  [ "$BRANCH" != main ] && printf '{"branch":"%s"}\n' "$BRANCH" >"$BASE/update-settings.json"
fi
# start with the computer, also without logging in (Raspberry Pi without screen); not allowed everywhere
# without systemd (OpenRC): a script in /etc/local.d that starts the three as this user (service "local", root needed)
BOOT=/etc/local.d/xplorio.start
if [ -z "$UPDATE" ] && [ "$INIT" = plain ] && [ -d /etc/local.d ] && command -v rc-update >/dev/null && [ ! -f "$BOOT" ]; then
  if ask "Xplorio mit dem Rechner starten (Datei $BOOT, $SUDO)? [J/n]" j; then
    printf '#!/bin/sh\n# Xplorio4Linux: starts MPD, tag service and web server as %s (written by install.sh)\nsu -s /bin/bash -l %s -c %s &\n' \
      "$ME" "$ME" "'bash \"$SVC\" start xplorio.target'" >"$TMP/xplorio.start"
    $SUDO sh -c "cp '$TMP/xplorio.start' '$BOOT' && chmod 755 '$BOOT' && rc-update add local default" >/dev/null 2>&1 ||
      say "Hinweis: ging nicht. Xplorio dann nach dem Einschalten mit „xplorio start“ starten."
  fi
fi
if [ -z "$UPDATE" ] && [ "$INIT" = systemd ] && command -v loginctl >/dev/null && [ "$(loginctl show-user "$ME" -p Linger --value 2>/dev/null)" != yes ]; then
  loginctl enable-linger "$ME" >/dev/null 2>&1 || say "Hinweis: Xplorio startet erst, wenn du angemeldet bist (sonst einmal: sudo loginctl enable-linger $ME)."
fi

[ -n "$UPDATE" ] && { say "Fertig."; exit 0; }
# the computer without a screen (Raspberry Pi, netbook): "Ausschalten" on the System page instead of the power button
if [ ! -f /etc/sudoers.d/xplorio-power ] && [ ! -f /etc/doas.d/xplorio-power.conf ] && [ -z "$YES" ]; then
  ask "Den Rechner von der Seite System aus ausschalten und neu starten können? ($SUDO) [J/n]" j && setup_power
fi
# without systemd and without a desktop nothing mounts USB sticks: offer it once (the place USB must still be free)
if [ "$INIT" = plain ] && [ -z "$YES" ] && [ ! -f /etc/xplorio-usbmount.conf ] && [ ! -L "$BASE/musik/USB" ] && command -v blkid >/dev/null; then
  ask "USB-Sticks automatisch einhängen, wie bei Volumio (unter USB)? ($SUDO) [J/n]" j && setup_automount "$APP/tools/linux/xplorio-usbmount.sh"
fi
IP=$(hostname -I 2>/dev/null | awk '{print $1}')
[ -z "$IP" ] && IP=$(ip -o -4 addr show scope global 2>/dev/null | awk '{sub(/\/.*/, "", $4); print $4; exit}')
say ""
if [ "$INIT" = systemd ] || [ -f "$BOOT" ]; then say "Fertig. Xplorio läuft und startet ab jetzt mit dem Computer."
else say "Fertig. Xplorio läuft (nach dem Einschalten starten mit: xplorio start)."; fi
say "  Auf diesem Rechner:   http://localhost:$WEB_PORT/"
[ -n "$IP" ] && say "  Auf Handy und Tablet: http://$IP:$WEB_PORT/"
say "Alles Weitere (Musikordner, Audio-Ausgabe, Aktualisieren) unter Zahnrad → Einstellungen."
say "Starten und öffnen: Symbol „Xplorio“ auf dem Schreibtisch oder im Menü. Beenden: Rechtsklick darauf → „Xplorio beenden“,"
say "auf der Seite System oder im Terminal mit: xplorio stop  (der Befehl geht nach dem nächsten Anmelden)."
command -v xdg-open >/dev/null && { [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; } && xdg-open "http://localhost:$WEB_PORT/" >/dev/null 2>&1 &
exit 0
