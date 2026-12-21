#!/bin/bash
# Baut die Apple-TV-App und spielt sie übers Netz aufs gekoppelte Apple TV, mit dem Apple-Konto,
# das in Xcode eingetragen ist. Damit erneuert sich auch das 7-Tage-Profil des kostenlosen Kontos.
# Läuft auf dem Mac, auf dem Xcode installiert ist und das Apple TV schon einmal gekoppelt wurde.
#
#   tvos/tools/aufspielen.sh              einmal bauen und aufspielen
#   tvos/tools/aufspielen.sh --einrichten  jeden Tag automatisch (Standard 13:00, Uhrzeit als 2. Argument, z. B. 18:30)
#   tvos/tools/aufspielen.sh --entfernen   die tägliche Automatik wieder abschalten
#
# Einstellbar über Umgebungsvariablen: XPLORIO_TEAM (Team-ID), XPLORIO_BUNDLE (Bundle ID),
# XPLORIO_ATV (Name oder Kennung des Apple TV), XPLORIO_PULL=0 (kein git pull vorher),
# XPLORIO_SLEEP=0 (das Apple TV danach nicht wieder schlafen legen; braucht sonst pyatv, siehe README).

set -o pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
PROJ="$REPO/tvos/XplorioArt.xcodeproj"
LABEL="de.xplorio.aufspielen"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/xplorio-aufspielen.log"
WORK="$HOME/Library/Caches/xplorio-aufspielen"

note() {   # Meldung in der Mitteilungszentrale und im Terminal
  echo "$(date '+%Y-%m-%d %H:%M') $1"
  osascript -e "display notification \"$1\" with title \"Xplorio Art\"" >/dev/null 2>&1 || true
}

case "$1" in
  --einrichten)
    T="${2:-13:00}"; H="${T%%:*}"; M="${T##*:}"
    mkdir -p "$HOME/Library/LaunchAgents" "$(dirname "$LOG")"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$HERE/aufspielen.sh</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>$((10#$H))</integer><key>Minute</key><integer>$((10#$M))</integer></dict>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
EOF
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
    launchctl bootstrap "gui/$(id -u)" "$PLIST" && echo "Eingerichtet: jeden Tag um $T. Protokoll: $LOG"
    exit $?
    ;;
  --entfernen)
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
    rm -f "$PLIST" && echo "Automatik entfernt."
    exit 0
    ;;
esac

# launchd startet mit kargem PATH: Homebrew und pip --user dazunehmen (für atvremote)
for d in /opt/homebrew/bin /usr/local/bin "$HOME"/Library/Python/*/bin; do [ -d "$d" ] && PATH="$PATH:$d"; done
export PATH

# zeigt xcode-select nur auf die Command Line Tools, nimmt das Skript Xcode selbst
if ! xcrun -f devicectl >/dev/null 2>&1; then
  X="$(ls -d /Applications/Xcode*.app 2>/dev/null | head -1)"
  [ -n "$X" ] && export DEVELOPER_DIR="$X/Contents/Developer"
fi
xcrun -f devicectl >/dev/null 2>&1 || { note "Xcode fehlt (oder ist älter als Version 15)"; exit 1; }
mkdir -p "$WORK"

# 1. den neuesten Stand holen (bleibt beim alten, wenn das nicht geht)
if [ "${XPLORIO_PULL:-1}" = 1 ]; then
  git -C "$REPO" pull --ff-only -q 2>&1 || echo "git pull ging nicht, baue den vorhandenen Stand"
fi

# 2. Team und Bundle ID: aus der Umgebung, sonst aus dem Projekt, sonst aus dem Entwicklerzertifikat im Schlüsselbund
PBX="$PROJ/project.pbxproj"
TEAM="${XPLORIO_TEAM:-$(sed -n 's/.*DEVELOPMENT_TEAM = \([A-Z0-9]\{10\}\);.*/\1/p' "$PBX" | head -1)}"
if [ -z "$TEAM" ]; then
  TEAM="$(security find-certificate -a -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject 2>/dev/null \
          | grep -o 'OU *= *[A-Z0-9]\{10\}' | head -1 | grep -o '[A-Z0-9]\{10\}$')"
fi
BUNDLE="${XPLORIO_BUNDLE:-$(grep -m1 -o 'PRODUCT_BUNDLE_IDENTIFIER = [^;]*' "$PBX" | sed 's/.*= //')}"
[ -n "$TEAM" ] || { note "Kein Team gefunden: einmal in Xcode signieren oder XPLORIO_TEAM setzen"; exit 1; }

# 3. das Apple TV unter den gekoppelten Geräten suchen
xcrun devicectl list devices --json-output "$WORK/devices.json" >/dev/null 2>&1
ATV="$(/usr/bin/python3 - "$WORK/devices.json" "${XPLORIO_ATV:-}" <<'EOF'
import json, sys
want = sys.argv[2].lower()
try: devs = json.load(open(sys.argv[1]))["result"]["devices"]
except Exception: devs = []
for d in devs:
    hw, dp = d.get("hardwareProperties", {}), d.get("deviceProperties", {})
    kind = (str(hw.get("platform", "")) + " " + str(hw.get("deviceType", "")) + " " + str(hw.get("productType", ""))).lower()
    if "tv" not in kind: continue
    if str(hw.get("reality", "physical")).lower() != "physical": continue   # keine Simulatoren
    if want and want not in (dp.get("name", "").lower(), d.get("identifier", "").lower(), hw.get("udid", "").lower()): continue
    print(d["identifier"] + "\t" + dp.get("name", "")); break
EOF
)"
if [ -z "$ATV" ]; then
  echo "Geräte, die Xcode kennt:"; xcrun devicectl list devices 2>&1 | tail -20
  note "Kein gekoppeltes Apple TV gefunden"; exit 1
fi

# 4. bauen und signieren; -allowProvisioningUpdates holt ein neues Profil mit dem Konto aus Xcode
echo "Baue für Team $TEAM, Bundle $BUNDLE"
xcodebuild -project "$PROJ" -target XplorioArt -configuration Release -sdk appletvos \
  SYMROOT="$WORK/build" OBJROOT="$WORK/obj" \
  DEVELOPMENT_TEAM="$TEAM" PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE" CODE_SIGN_STYLE=Automatic \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration build > "$WORK/build.log" 2>&1
if ! grep -q "BUILD SUCCEEDED" "$WORK/build.log"; then
  grep -E "error:" "$WORK/build.log" | sort -u | head -10
  note "Bauen fehlgeschlagen, siehe $WORK/build.log"; exit 1
fi

# 5. aufspielen
ATVNAME="${ATV#*$'\t'}"; ATV="${ATV%%$'\t'*}"

# schlief das Apple TV vorher? Das geht nur mit pyatv (atvremote), siehe README
ASLEEP=0
if command -v atvremote >/dev/null && [ "${XPLORIO_SLEEP:-1}" = 1 ]; then
  atvremote -n "$ATVNAME" power_state 2>/dev/null | grep -qi "off" && ASLEEP=1
fi

# Der erste Versuch scheitert oft mit „connection could not be established“ (CoreDevice 4000 / RemotePairing 1001):
# die Verbindung zum Apple TV (ein Tunnel übers Netz) war eingeschlafen und steht erst, nachdem dieser Versuch sie
# geweckt hat. Darum bis zu dreimal, mit einer kleinen Pause dazwischen.
install() { xcrun devicectl device install app --device "$ATV" "$WORK/build/Release-appletvos/XplorioArt.app" > "$WORK/install.log" 2>&1; }
OK=0
for TRY in 1 2 3; do
  if install; then OK=1; break; fi
  [ "$TRY" = 3 ] && break
  grep -q "could not be established\|connectivity was interrupted\|error 4000\|error 1001" "$WORK/install.log" || break
  echo "Verbindung zum Apple TV noch nicht bereit, neuer Versuch in 5 s ($((TRY + 1)). von 3)"
  sleep 5
done
if [ "$OK" = 1 ]; then
  note "App aufs Apple TV gespielt, gültig für 7 Tage"
  if [ "$ASLEEP" = 1 ]; then          # wieder schlafen legen, aber nur, wenn es vorher schlief
    sleep 10
    atvremote -n "$ATVNAME" turn_off >/dev/null 2>&1 && echo "Apple TV wieder im Ruhezustand"
  fi
else
  tail -5 "$WORK/install.log"
  note "Aufspielen fehlgeschlagen (Apple TV aus oder nicht erreichbar?)"; exit 1
fi
