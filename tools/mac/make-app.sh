#!/bin/bash
# make-app: builds the Mac program Xplorio.app (own window, own icon; opening starts MPD, tag service and web server,
# closing stops them). Runs on the Mac from the downloaded Xplorio folder:
#   bash tools/mac/make-app.sh
# Needs Homebrew's mpd and node and Apple's command line tools (swiftc; come with Homebrew, else: xcode-select --install).
# The first time it asks for the music folder. An existing test setup in ~/xplorio-mpd (docs) is taken over, with its
# library and history. Settings: ~/Library/Application Support/Xplorio (xplorio.conf, config.local.js, mpd/).
# Running it again (e.g. after downloading a newer version) replaces the program and keeps the settings.
# For tests: XPLORIO_SUPPORT, XPLORIO_APPS (target folder), XPLORIO_MUSIC (no folder dialog), XPLORIO_NO_SWIFT=1.
set -e
export PATH="/opt/homebrew/bin:/opt/local/bin:/usr/local/bin:$PATH"   # Homebrew (Apple silicon), MacPorts (old Macs), Homebrew (Intel)
# MPD forks to run in the background; macOS stops a forked program that had started Objective-C classes (MacPorts' MPD:
# "+[NSNumber initialize] may have been in progress ... when fork() was called"). This switches that check off for MPD.
export OBJC_DISABLE_INITIALIZE_FORK_SAFETY=YES
SRC=$(cd "$(dirname "$0")/../.." && pwd -P)
SUPPORT="${XPLORIO_SUPPORT:-$HOME/Library/Application Support/Xplorio}"
[ -f "$SRC/xplorio.html" ] && [ -d "$SRC/tags" ] || { echo "make-app: $SRC is not the Xplorio folder" >&2; exit 1; }

fail() { echo; echo "make-app: $1" >&2; exit 1; }
command -v node >/dev/null || fail "node fehlt. Am einfachsten installiert tools/mac/install.sh alles, sonst: brew install mpd mpc node"
command -v mpd >/dev/null  || fail "mpd fehlt. Am einfachsten installiert tools/mac/install.sh alles, sonst: brew install mpd mpc node"
if [ -z "$XPLORIO_NO_SWIFT" ]; then
  command -v swiftc >/dev/null || fail "swiftc fehlt. Bitte zuerst: xcode-select --install"
fi
if [ -z "$XPLORIO_APPS" ] && pgrep -x Xplorio >/dev/null 2>&1; then fail "Xplorio läuft gerade. Bitte zuerst das Xplorio-Fenster schließen."; fi

if [ -n "$XPLORIO_APPS" ]; then APPS="$XPLORIO_APPS"
elif [ -w /Applications ]; then APPS=/Applications
else APPS="$HOME/Applications"; fi
mkdir -p "$APPS" "$SUPPORT"

confValue() { sed -n "s/^[[:space:]]*$1[[:space:]]*\"\\{0,1\\}\\([^\"]*\\)\"\\{0,1\\}[[:space:]]*\$/\\1/p" "$2" | head -1; }

# ---------- MPD and folders (only the first time) ----------
if [ -f "$SUPPORT/xplorio.conf" ]; then
  echo "Einstellungen vorhanden: $SUPPORT/xplorio.conf"
elif [ -f "$HOME/xplorio-mpd/mpd.conf" ]; then
  echo "Übernehme die bisherige Einrichtung aus ~/xplorio-mpd"
  MPD_CONF="$HOME/xplorio-mpd/mpd.conf"
  MUSIC_ROOT=$(confValue music_directory "$MPD_CONF")
  MPD_PORT=$(confValue port "$MPD_CONF"); MPD_PORT=${MPD_PORT:-6600}
  if [ -d "$HOME/xplorio-mpd/xplorio-daten" ]; then TAGS_DATA="$HOME/xplorio-mpd/xplorio-daten"; else TAGS_DATA="$SUPPORT/daten"; fi
else
  MUSIC="$XPLORIO_MUSIC"
  if [ -z "$MUSIC" ]; then
    echo "Bitte im Fenster den Ordner mit deiner Musik wählen …"
    MUSIC=$(osascript -e 'POSIX path of (choose folder with prompt "Wo liegt deine Musik?")') || fail "kein Musikordner gewählt"
  fi
  MUSIC=${MUSIC%/}
  [ -d "$MUSIC" ] || fail "Ordner nicht gefunden: $MUSIC"
  M="$SUPPORT/mpd"
  mkdir -p "$M/daten"
  # Xplorio expects the music below INTERNAL, USB or NAS: a folder that already has them is used as it is,
  # otherwise it appears as USB
  if [ -d "$MUSIC/INTERNAL" ] || [ -d "$MUSIC/USB" ] || [ -d "$MUSIC/NAS" ]; then
    MUSIC_ROOT="$MUSIC"
  else
    mkdir -p "$M/musik"
    rm -f "$M/musik/USB"
    ln -s "$MUSIC" "$M/musik/USB"
    MUSIC_ROOT="$M/musik"
  fi
  MPD_PORT=6600
  MPD_CONF="$M/mpd.conf"
  if [ "$(uname)" = Darwin ]; then OUT='  type       "osx"
  name       "Mac"'; else OUT='  type       "null"
  name       "null"'; fi
  cat >"$MPD_CONF" <<EOF
music_directory "$MUSIC_ROOT"
db_file         "$M/daten/db"
state_file      "$M/daten/state"
pid_file        "$M/daten/pid"
log_file        "$M/daten/log"
bind_to_address "127.0.0.1"
port            "$MPD_PORT"
audio_output {
$OUT
  mixer_type "software"
}
EOF
  TAGS_DATA="$SUPPORT/daten"
  NEW_LIBRARY=1
fi
if [ ! -f "$SUPPORT/xplorio.conf" ]; then
  {
    echo "# Xplorio on the Mac (written by tools/mac/make-app.sh)"
    printf 'SUPPORT="%s"\nMPD_CONF="%s"\nMPD_PORT="%s"\nMUSIC_ROOT="%s"\nTAGS_DATA="%s"\n' "$SUPPORT" "$MPD_CONF" "$MPD_PORT" "$MUSIC_ROOT" "$TAGS_DATA"
  } >"$SUPPORT/xplorio.conf"
fi
# MPD's own playlists (smart playlists, favourites): a folder for them, also in a setup from before
MC=$(sed -n 's/^MPD_CONF="\(.*\)"$/\1/p' "$SUPPORT/xplorio.conf" | head -1)
if [ -f "$MC" ] && ! grep -q '^[[:space:]]*playlist_directory' "$MC"; then
  mkdir -p "$SUPPORT/mpd/playlists"
  printf 'playlist_directory "%s"\n' "$SUPPORT/mpd/playlists" >>"$MC"
  CONF_CHANGED=1
fi
# VU meter: MPD's fifo output (name with "VU", fixed format; switched on by the tag service only while the meters show)
if [ -f "$MC" ] && ! awk '{l=tolower($0)} l~/audio_output/{b=1;f=0;v=0} b&&l~/type[ \t]+"fifo"/{f=1} b&&l~/name[ \t]+"[^"]*vu/{v=1} b&&l~/}/{if(f&&v)x=1;b=0} END{exit !x}' "$MC"; then
  mkdir -p "$SUPPORT/mpd"
  printf 'audio_output {\n  type       "fifo"\n  name       "VU"\n  path       "%s"\n  format     "44100:16:2"\n  enabled    "no"\n}\n' "$SUPPORT/mpd/vu.fifo" >>"$MC"
  CONF_CHANGED=1
fi
# Listening on the phone (headphones button): MPD's stream output, MP3 (plays everywhere, Safari too). Only if this MPD
# has the httpd output and the lame encoder (else it would not start); off until someone listens; only for this Mac, the
# tag service passes it on. Port: 8000, or the next free one in mpd.conf.
if [ -f "$MC" ] && ! grep -qi '^[[:space:]]*type[[:space:]]*"httpd"' "$MC" && command -v mpd >/dev/null; then
  V=$(mpd --version 2>/dev/null)
  hasPlugin() { printf '%s\n' "$V" | tr '[]\t' '   ' | awk -v s="$1" -v p="$2" '$0 ~ "^"s" plugins:" {o=1;next} /^[A-Z][a-z]+ plugins:/{o=0} o { for (i = 1; i <= NF; i++) if ($i == p) f=1 } END{exit !f}'; }
  if hasPlugin Output httpd && hasPlugin Encoder lame; then
    SP=8000
    while grep -q "^[[:space:]]*port[[:space:]]*\"$SP\"" "$MC"; do SP=$((SP + 1)); done
    printf 'audio_output {\n  type            "httpd"\n  name            "Mobile"\n  encoder         "lame"\n  bitrate         "192"\n  format          "44100:16:2"\n  port            "%s"\n  bind_to_address "127.0.0.1"\n  always_on       "yes"\n  tags            "yes"\n  enabled         "no"\n}\n' "$SP" >>"$MC"
    CONF_CHANGED=1
  else
    echo "Hinweis: Dieses MPD kann keinen MP3-Stream (httpd/lame), Mithören auf dem Handy bleibt aus."
  fi
fi
# mpd.conf changed while MPD runs: stop it, Xplorio starts it again with the new settings
[ -n "$CONF_CHANGED" ] && command -v mpd >/dev/null && mpd "$MC" --kill >/dev/null 2>&1 || true
# own settings of the interface; MPD as the player
CL="$SUPPORT/config.local.js"
[ -f "$CL" ] || echo "/* own settings (see web/config.js); kept when the program is rebuilt */" >"$CL"
grep -q "PLAYER" "$CL" || echo "window.APP_CONFIG.PLAYER = 'mpd';" >>"$CL"

# ---------- the program ----------
echo "Baue Xplorio.app …"
TMP=$(mktemp -d)
B="$TMP/Xplorio.app/Contents"
R="$B/Resources/xplorio"
mkdir -p "$B/MacOS" "$R/mac"
cp "$SRC/xplorio.html" "$R/"
cp -R "$SRC/web" "$SRC/server" "$SRC/tags" "$SRC/rotel" "$R/"
rm -f "$R/web/config.local.js"
ln -s "$CL" "$R/web/config.local.js"
cp "$SRC/tools/mac/xplorio-services.sh" "$R/mac/"
cp "$SRC/tools/mac/xplorio-update.sh" "$R/mac/"      # update from the settings page
mkdir -p "$R/essentia"
cp "$SRC/tools/essentia/analyse.py" "$R/essentia/"   # audio analysis (settings page; needs Python with Essentia)
chmod +x "$R/mac/xplorio-services.sh"
ln -s "$SUPPORT/xplorio.conf" "$B/Resources/xplorio.conf"
VERSION=$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$SRC/plugin/package.json" | head -1)
cat >"$B/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Xplorio</string>
  <key>CFBundleDisplayName</key><string>Xplorio</string>
  <key>CFBundleIdentifier</key><string>local.xplorio.mac</string>
  <key>CFBundleExecutable</key><string>Xplorio</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VERSION:-1.0}</string>
  <key>CFBundleVersion</key><string>${VERSION:-1.0}</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.music</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key><true/>
    <key>NSAllowsArbitraryLoadsInWebContent</key><true/>
  </dict>
</dict>
</plist>
EOF
if [ -z "$XPLORIO_NO_SWIFT" ]; then
  swiftc -O -o "$B/MacOS/Xplorio" "$SRC/tools/mac/Xplorio.swift" || fail "Übersetzen fehlgeschlagen (Meldungen oben)"
  swiftc -O -o "$R/mac/audiodevices" "$SRC/tools/mac/audiodevices.swift" || echo "Hinweis: Geräteliste nicht übersetzt, Xplorio nimmt die Namen aus system_profiler."
  swiftc -O -o "$R/mac/smctemp" "$SRC/tools/mac/smctemp.swift" || echo "Hinweis: Temperaturanzeige nicht übersetzt, die System-Seite zeigt dann keine Temperatur."
else
  printf '#!/bin/bash\nexec /bin/bash "$(dirname "$0")/../Resources/xplorio/mac/xplorio-services.sh" start\n' >"$B/MacOS/Xplorio"
  chmod +x "$B/MacOS/Xplorio"
fi
# icon from the app icon (web/icons/icon-512.png)
if command -v sips >/dev/null && command -v iconutil >/dev/null; then
  IS="$TMP/AppIcon.iconset"
  mkdir -p "$IS"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$SRC/web/icons/icon-512.png" --out "$IS/icon_${s}x${s}.png" >/dev/null 2>&1 || true
    d=$((s * 2)); [ $d -le 512 ] && sips -z $d $d "$SRC/web/icons/icon-512.png" --out "$IS/icon_${s}x${s}@2x.png" >/dev/null 2>&1 || true
  done
  cp "$SRC/web/icons/icon-512.png" "$IS/icon_512x512.png"
  iconutil -c icns "$IS" -o "$B/Resources/AppIcon.icns" 2>/dev/null || echo "(Icon konnte nicht erstellt werden, Xplorio läuft trotzdem)"
fi
command -v codesign >/dev/null && codesign --force --deep --sign - "$TMP/Xplorio.app" >/dev/null 2>&1 || true

# an existing Xplorio.app keeps its folder, only its contents are replaced: a login item ("open at login") points to that
# folder, deleting and moving a new one there left it pointing to nothing, so Xplorio no longer started after an update
if [ -d "$APPS/Xplorio.app/Contents" ] && [ ! -L "$APPS/Xplorio.app" ]; then
  rm -rf "$APPS/Xplorio.app/Contents.alt"
  mv "$APPS/Xplorio.app/Contents" "$APPS/Xplorio.app/Contents.alt"
  mv "$TMP/Xplorio.app/Contents" "$APPS/Xplorio.app/Contents"
  rm -rf "$APPS/Xplorio.app/Contents.alt"
  touch "$APPS/Xplorio.app"
else
  rm -rf "$APPS/Xplorio.app"
  mv "$TMP/Xplorio.app" "$APPS/"
fi
rm -rf "$TMP"
command -v xattr >/dev/null && xattr -dr com.apple.quarantine "$APPS/Xplorio.app" 2>/dev/null || true
# tell Launch Services about the new version at once (else the first start after the update, at login too, may wait for it)
LSREG=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
[ -x "$LSREG" ] && "$LSREG" -f "$APPS/Xplorio.app" >/dev/null 2>&1 || true
# start at login (settings page, card "Xplorio aktualisieren"): the launch agent opens the app by its path; written again
# here in case the app now lives in another folder
AGENT="${XPLORIO_LAUNCH_AGENT:-$HOME/Library/LaunchAgents/local.xplorio.autostart.plist}"
if [ -f "$AGENT" ]; then
  node -e 'require(process.argv[1]).writeAgent(process.argv[2], process.argv[3])' "$SRC/tags/macupdate.js" "$AGENT" "$APPS/Xplorio.app" ||
    echo "Hinweis: Autostart konnte nicht aktualisiert werden."
fi

# a new library: start MPD once and read the music in, so the first start shows it
if [ -n "$NEW_LIBRARY" ] && command -v mpc >/dev/null; then
  echo "Lese die Musik ein (läuft im Hintergrund weiter) …"
  (nohup mpd "$MPD_CONF" --no-daemon >/dev/null 2>&1 </dev/null &)   # as xplorio-services.sh starts it
  sleep 1
  mpc -p "$MPD_PORT" update >/dev/null 2>&1 || true
fi

# another program named Xplorio (e.g. a Safari web app for Xplorio on a Volumio box, "Add to Dock") makes
# "open -a Xplorio" and Spotlight start that one instead of this one: it shows the old address, MPD and node stay off
for o in /Applications/Xplorio.app "$HOME/Applications/Xplorio.app"; do
  [ -d "$o" ] || continue
  [ "$(cd "$o" && pwd -P)" = "$(cd "$APPS/Xplorio.app" && pwd -P)" ] && continue
  echo
  echo "Achtung: Es gibt noch ein anderes Programm „$(basename "$o" .app)“: $o"
  echo "Das ist nicht Xplorio4Mac (vielleicht eine Safari-Web-App für Volumio). Bitte löschen oder umbenennen,"
  echo "sonst öffnet der Mac womöglich das statt $APPS/Xplorio.app."
done
[ -n "$XPLORIO_APP_PATH_FILE" ] && printf '%s\n' "$APPS/Xplorio.app" >"$XPLORIO_APP_PATH_FILE"

echo
echo "Fertig: $APPS/Xplorio.app"
echo "Öffnen per Doppelklick (oder im Launchpad). Zum Dock hinzufügen: Xplorio öffnen, dann Rechtsklick aufs Dock-Symbol"
echo "→ Optionen → Im Dock behalten. Schließen des Fensters beendet Xplorio samt MPD."
