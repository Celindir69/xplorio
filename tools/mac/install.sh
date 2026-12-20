#!/bin/bash
# Xplorio4Mac in one go: installs what is missing, loads Xplorio from GitHub and builds Xplorio.app (make-app.sh).
# Once, in the Terminal, as the normal user (not with sudo):
#   curl -fsSL -o xplorio-mac.sh https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/mac/install.sh
#   bash xplorio-mac.sh
# (macOS has curl but no wget; with wget from Homebrew/MacPorts: wget -O xplorio-mac.sh <same address>.)
# What it does:
#   1. Apple's command line tools (swiftc, needed to build the program): if missing, starts their installation.
#   2. MPD, mpc and Node.js (18 or newer): if one is missing, installs it with Homebrew or MacPorts. Both there: asks
#      which. Neither there: offers to install the one that fits this Mac (Homebrew on Apple silicon with macOS 15 or
#      newer, MacPorts on Intel Macs and older macOS, which Homebrew no longer supports).
#   3. Loads Xplorio (Zip from GitHub) and runs tools/mac/make-app.sh: asks for the music folder (first time only),
#      writes the settings and builds Xplorio.app in Programme. Running it again updates; the settings stay.
# Options:
#   --branch <name>   other branch on GitHub (default: main)
#   --music <folder>  music folder (no folder dialog; first time only)
#   --brew | --port   install missing programs with this one (no question)
#   --yes             no questions (missing programs are installed with the fitting package manager)
#   --no-open         do not open Xplorio at the end
# Tests: XPLORIO_DRYRUN=1 (only shows the steps), XPLORIO_MACOS (macOS version), XPLORIO_ARM (1 = Apple silicon),
#        XPLORIO_ZIP_URL, XPLORIO_PM_PATH (searched first, default: the folders of
#        Homebrew and MacPorts), XPLORIO_ALLOW_ROOT, and make-app.sh's XPLORIO_SUPPORT, XPLORIO_APPS, XPLORIO_NO_SWIFT.
# bash 3.2 (macOS).
set -u
BRANCH=main; BRANCH_SET=""; MUSIC=""; YES=""; PICK=""; OPEN=1
while [ $# -gt 0 ]; do
  case "$1" in
    --branch) BRANCH="${2:-main}"; BRANCH_SET=1; shift ;;
    --music) MUSIC="${2:-}"; shift ;;
    --brew) PICK=brew ;;
    --port|--macports) PICK=port ;;
    --yes|-y) YES=1 ;;
    --no-open) OPEN="" ;;
    -h|--help) sed -n '2,23p' "$0"; exit 0 ;;
    *) echo "Unbekannte Option: $1" >&2; exit 2 ;;
  esac
  shift
done
REPO="${XPLORIO_REPO:-Celindir69/xplorio}"
DRY="${XPLORIO_DRYRUN:-}"
PM_PATH="${XPLORIO_PM_PATH-/opt/homebrew/bin:/opt/local/bin:/opt/local/sbin:/usr/local/bin}"   # Homebrew (Apple silicon), MacPorts, Homebrew (Intel)
[ -n "$PM_PATH" ] && export PATH="$PM_PATH:$PATH"
say() { printf '%s\n' "$*"; }
fail() { say ""; say "Fehler: $*" >&2; exit 1; }
ask() {   # question, default (j/n) -> 0 for yes
  [ -n "$YES" ] && return 0
  local a; printf '%s ' "$1"; read -r a </dev/tty || a=""
  [ -z "$a" ] && a="$2"
  case "$a" in [jJyY]*) return 0 ;; *) return 1 ;; esac
}
run() {   # shows a command and runs it (XPLORIO_DRYRUN: only shows it)
  say "+ $*"
  [ -n "$DRY" ] && return 0
  "$@"
}

if [ -z "${XPLORIO_MACOS:-}" ]; then
  [ "$(uname -s)" = Darwin ] || fail "Dieses Skript ist für den Mac. Für Linux: tools/linux/install.sh"
fi
[ "$(id -u)" -ne 0 ] || [ -n "${XPLORIO_ALLOW_ROOT:-}" ] || fail "Bitte als normaler Benutzer starten, nicht mit sudo (das Skript fragt selbst nach dem Passwort, wenn es etwas installieren muss)."
MACOS="${XPLORIO_MACOS:-$(sw_vers -productVersion 2>/dev/null)}"
MAJOR="${MACOS%%.*}"; MAJOR="${MAJOR:-0}"
if [ "$MAJOR" = 10 ]; then MINOR=$(printf '%s' "$MACOS" | cut -d. -f2); KEY="10.${MINOR:-0}"; else KEY="$MAJOR"; fi
ARM="${XPLORIO_ARM:-}"
[ -n "$ARM" ] || { [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ] && ARM=1 || ARM=0; }   # also under Rosetta
if [ "$ARM" = 1 ]; then CPU="Apple silicon"; else CPU="Intel"; fi
say "Xplorio4Mac: macOS $MACOS ($CPU)"
if [ "$MAJOR" = 10 ] && [ "${MINOR:-0}" -lt 13 ] 2>/dev/null; then
  say "Hinweis: macOS $MACOS ist sehr alt. Xplorio.app braucht macOS 11 oder neuer; die Dienste laufen vielleicht trotzdem."
fi

# ---------- Apple's command line tools (swiftc; Homebrew installs them itself, MacPorts needs them first) ----------
cltOk() { xcode-select -p >/dev/null 2>&1 && [ -x "$(xcode-select -p 2>/dev/null)/usr/bin/swiftc" -o -x /Library/Developer/CommandLineTools/usr/bin/swiftc -o -x "$(xcode-select -p 2>/dev/null)/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc" ]; }
if [ -z "${XPLORIO_NO_SWIFT:-}" ] && ! cltOk; then
  say ""
  say "Es fehlen Apples Befehlszeilenwerkzeuge (zum Bauen des Programms)."
  if [ -n "$DRY" ]; then say "+ xcode-select --install"
  else
    xcode-select --install >/dev/null 2>&1
    say "Bitte im Fenster, das jetzt aufgeht, auf „Installieren“ klicken. Das dauert einige Minuten; das Skript wartet …"
    i=0
    until cltOk; do
      sleep 10; i=$((i + 1))
      [ $i -gt 360 ] && fail "Die Befehlszeilenwerkzeuge sind nach einer Stunde noch nicht da. Bitte von Hand: xcode-select --install, danach dieses Skript noch einmal."
    done
    say "Befehlszeilenwerkzeuge sind da."
  fi
fi

# ---------- MPD, mpc, Node.js ----------
nodeOk() { command -v node >/dev/null && [ "$(node -e 'process.stdout.write(String(process.versions.node.split(".")[0]))' 2>/dev/null || echo 0)" -ge 18 ] 2>/dev/null; }
missing() {
  local n=""
  command -v mpd >/dev/null || n="$n mpd"
  command -v mpc >/dev/null || n="$n mpc"
  nodeOk || n="$n node"
  printf '%s' "${n# }"
}
HAVE_BREW=""; HAVE_PORT=""
command -v brew >/dev/null && HAVE_BREW=1
command -v port >/dev/null && HAVE_PORT=1
# the package manager that fits this Mac: Homebrew supports Apple silicon with the current macOS versions (15 or newer);
# Intel Macs (Tier 3 since Homebrew 5) and older macOS versions are better off with MacPorts
if [ "$ARM" = 1 ] && [ "$MAJOR" -ge 15 ] 2>/dev/null; then FIT=brew; else FIT=port; fi
pmName() { [ "$1" = brew ] && echo Homebrew || echo MacPorts; }

installBrew() {
  say ""
  say "Installiere Homebrew (https://brew.sh; fragt nach deinem Passwort) …"
  if [ -n "$DRY" ]; then say '+ /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'; HAVE_BREW=1; return 0; fi
  local s; s=$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh) || fail "Homebrew-Installer nicht geladen."
  if [ -n "$YES" ]; then NONINTERACTIVE=1 /bin/bash -c "$s" || fail "Homebrew ließ sich nicht installieren (Meldungen oben)."
  else /bin/bash -c "$s" </dev/tty || fail "Homebrew ließ sich nicht installieren (Meldungen oben)."; fi
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && { eval "$("$b" shellenv)"; break; }; done
  command -v brew >/dev/null || fail "Homebrew ist installiert, aber brew wird nicht gefunden."
  HAVE_BREW=1
}
codename() {
  case "$1" in
    10.9) echo Mavericks ;; 10.10) echo Yosemite ;; 10.11) echo ElCapitan ;; 10.12) echo Sierra ;; 10.13) echo HighSierra ;;
    10.14) echo Mojave ;; 10.15) echo Catalina ;; 11) echo BigSur ;; 12) echo Monterey ;; 13) echo Ventura ;;
    14) echo Sonoma ;; 15) echo Sequoia ;; 26) echo Tahoe ;; *) echo "" ;;
  esac
}
installPorts() {
  say ""
  say "Installiere MacPorts (https://www.macports.org; fragt nach deinem Passwort) …"
  # the newest release; its installer package for this macOS version is MacPorts-<version>-<macOS>-<name>.pkg
  local url="" tag name k
  [ -n "$DRY" ] && url="https://github.com/macports/macports-base/releases/download/v…/MacPorts-…-$KEY-$(codename "$KEY").pkg"
  k=$(printf '%s' "$KEY" | sed 's/\./\\./g')
  [ -n "$url" ] || url=$(curl -fsSL https://api.github.com/repos/macports/macports-base/releases/latest 2>/dev/null |
        grep -o '"browser_download_url": *"[^"]*\.pkg"' | sed 's/.*"\(https[^"]*\)"$/\1/' |
        grep -E "/MacPorts-[0-9.]+-$k-[A-Za-z]+\.pkg$" | head -1)
  if [ -z "$url" ]; then
    tag=$(curl -fsSI https://github.com/macports/macports-base/releases/latest 2>/dev/null | tr -d '\r' |
          sed -n 's#^[Ll]ocation:.*/tag/v\([0-9.]*\)$#\1#p' | head -1)
    name=$(codename "$KEY")
    [ -n "$tag" ] && [ -n "$name" ] && url="https://github.com/macports/macports-base/releases/download/v$tag/MacPorts-$tag-$KEY-$name.pkg"
  fi
  [ -n "$url" ] || fail "Kein MacPorts-Installer für macOS $MACOS gefunden. Bitte von Hand: https://www.macports.org/install.php, danach dieses Skript noch einmal."
  say "+ curl -fL -o MacPorts.pkg $url"
  say "+ sudo installer -pkg MacPorts.pkg -target /"
  if [ -z "$DRY" ]; then
    curl -fL --progress-bar -o "$TMP/MacPorts.pkg" "$url" || fail "Download fehlgeschlagen: $url"
    sudo installer -pkg "$TMP/MacPorts.pkg" -target / || fail "MacPorts ließ sich nicht installieren."
    command -v port >/dev/null || fail "MacPorts ist installiert, aber port wird nicht gefunden."
  fi
  run sudo port -N selfupdate || say "Hinweis: port selfupdate ging nicht, es geht trotzdem weiter."
  HAVE_PORT=1
}
portNode() {   # newest Node.js port that installs (binary packages exist for most macOS versions)
  local p
  for p in nodejs22 nodejs20 nodejs18; do
    if [ -z "$DRY" ]; then port -q info --version "$p" >/dev/null 2>&1 || continue; fi
    run sudo port -N install "$p" && return 0
    say "$p ging nicht, versuche die nächste Version …"
  done
  return 1
}

TMP=$(mktemp -d "${TMPDIR:-/tmp}/xplorio-mac.XXXXXX") || fail "kein temporärer Ordner"
trap 'rm -rf "$TMP"' EXIT

MISSING=$(missing)
if [ -n "$MISSING" ]; then
  say ""
  say "Es fehlen: $MISSING"
  PM="$PICK"
  if [ -z "$PM" ]; then
    if [ -n "$HAVE_BREW" ] && [ -n "$HAVE_PORT" ]; then
      if [ -n "$YES" ]; then PM=$FIT
      else
        D=$([ "$FIT" = brew ] && echo b || echo p)
        printf 'Homebrew und MacPorts sind beide installiert. Womit installieren? [b = Homebrew, p = MacPorts] (Enter = %s) ' "$(pmName $FIT)"
        read -r a </dev/tty || a=""; [ -z "$a" ] && a=$D
        case "$a" in [bB]*|[hH]*) PM=brew ;; [pP]*|[mM]*) PM=port ;; *) fail "Abgebrochen." ;; esac
      fi
    elif [ -n "$HAVE_BREW" ]; then PM=brew
    elif [ -n "$HAVE_PORT" ]; then PM=port
    else
      PM=$FIT
      if [ "$FIT" = brew ]; then say "Weder Homebrew noch MacPorts ist installiert. Für diesen Mac passt Homebrew."
      else say "Weder Homebrew noch MacPorts ist installiert. Für diesen Mac ($CPU, macOS $MACOS) passt MacPorts; Homebrew unterstützt ihn nicht mehr richtig."; fi
      ask "$(pmName $FIT) jetzt installieren? [J/n]" j || fail "Ohne $MISSING geht es nicht. Bitte von Hand installieren, danach dieses Skript noch einmal."
    fi
  fi
  if [ "$PM" = brew ]; then
    [ -n "$HAVE_BREW" ] || installBrew
    P=""; for m in $MISSING; do P="$P $m"; done
    run brew install $P || fail "brew install$P hat nicht geklappt (Meldungen oben)."
  else
    [ -n "$HAVE_PORT" ] || installPorts
    say "MacPorts fragt beim Installieren nach deinem Passwort (sudo)."
    P=""; for m in $MISSING; do [ "$m" != node ] && P="$P $m"; done
    if [ -n "$P" ]; then run sudo port -N install $P || fail "port install$P hat nicht geklappt (Meldungen oben)."; fi
    case " $MISSING " in *" node "*) portNode || fail "Node.js ließ sich mit MacPorts nicht installieren." ;; esac
  fi
  hash -r
  if [ -z "$DRY" ]; then
    command -v mpd >/dev/null || fail "mpd fehlt noch."
    command -v mpc >/dev/null || fail "mpc fehlt noch."
    nodeOk || fail "Node.js 18 oder neuer fehlt noch$(command -v node >/dev/null && echo " (gefunden: $(node -v))")."
  fi
fi
command -v ffmpeg >/dev/null || say "Hinweis: ffmpeg fehlt (TIDAL spielt dann nur AAC). Nachrüsten: brew install ffmpeg bzw. sudo port install ffmpeg"
if [ -n "$DRY" ]; then say ""; say "Probelauf: als Nächstes Xplorio ($BRANCH) laden und tools/mac/make-app.sh ausführen."; exit 0; fi

# ---------- Xplorio: from the folder around this script, or from GitHub ----------
SHA=""
HERE="$(cd "$(dirname "$0")" 2>/dev/null && pwd)"
if [ -f "$HERE/../../xplorio.html" ] && [ -f "$HERE/make-app.sh" ]; then
  SRC="$(cd "$HERE/../.." && pwd)"
  say ""; say "Nehme Xplorio aus $SRC"
else
  URL="${XPLORIO_ZIP_URL:-https://github.com/$REPO/archive/refs/heads/$BRANCH.zip}"
  say ""; say "Lade Xplorio ($BRANCH) von GitHub …"
  curl -fL --progress-bar -o "$TMP/x.zip" "$URL" || fail "Download fehlgeschlagen: $URL"
  SHA=$(unzip -z "$TMP/x.zip" 2>/dev/null | grep -Eo '^[0-9a-f]{40}$' | head -1 || true)   # GitHub writes the commit into the comment
  unzip -q "$TMP/x.zip" -d "$TMP/x" || fail "Entpacken fehlgeschlagen"
  SRC=$(find "$TMP/x" -mindepth 1 -maxdepth 1 -type d | head -1)
fi
[ -f "$SRC/xplorio.html" ] && [ -f "$SRC/tools/mac/make-app.sh" ] || fail "Das ist kein Xplorio-Ordner: $SRC"

# make-app.sh replaces the program: Xplorio must not run
if [ -z "${XPLORIO_APPS:-}" ] && pgrep -xq Xplorio 2>/dev/null; then
  ask "Xplorio läuft gerade und wird zum Aktualisieren beendet. Weiter? [J/n]" j || fail "Abgebrochen."
  osascript -e 'quit app "Xplorio"' >/dev/null 2>&1
  i=0; while pgrep -xq Xplorio; do i=$((i + 1)); [ $i -gt 30 ] && fail "Xplorio lässt sich nicht beenden."; sleep 1; done
fi

say ""
[ -n "$MUSIC" ] && export XPLORIO_MUSIC="${MUSIC/#\~/$HOME}"
export XPLORIO_APP_PATH_FILE="$TMP/app-path"   # make-app.sh writes where it put Xplorio.app
bash "$SRC/tools/mac/make-app.sh" || fail "make-app.sh ist nicht durchgelaufen (Meldungen oben)."

# installed version for the settings page ("Xplorio aktualisieren"), as xplorio-update.sh writes it
SUPPORT="${XPLORIO_SUPPORT:-$HOME/Library/Application Support/Xplorio}"
if [ -n "$SHA" ]; then
  printf '{"sha":"%s","branch":"%s","at":"%s","ok":true,"error":""}\n' "$SHA" "$BRANCH" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$SUPPORT/update.json"
  # the update on the settings page follows this branch (else the Mac's default branch)
  { [ -n "$BRANCH_SET" ] || [ ! -f "$SUPPORT/update-settings.json" ]; } && printf '{"branch":"%s"}\n' "$BRANCH" >"$SUPPORT/update-settings.json"
fi

if [ -n "$OPEN" ] && [ -z "${XPLORIO_APPS:-}" ] && command -v open >/dev/null && [ "$(uname -s)" = Darwin ]; then
  say "Öffne Xplorio …"
  # by its path: "open -a Xplorio" may start another program of that name (e.g. a Safari web app for Volumio)
  APP_PATH=$(cat "$TMP/app-path" 2>/dev/null)
  [ -d "$APP_PATH" ] || APP_PATH=/Applications/Xplorio.app
  [ -d "$APP_PATH" ] || APP_PATH="$HOME/Applications/Xplorio.app"
  open "$APP_PATH" >/dev/null 2>&1 || say "Xplorio bitte von Hand öffnen (Programme → Xplorio)."
fi
exit 0
