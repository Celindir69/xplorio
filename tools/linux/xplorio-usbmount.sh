#!/bin/sh
# Xplorio4Linux ohne Desktop (Alpine mit mdev oder udev): hängt einen eingesteckten USB-Stick oder eine USB-Platte
# automatisch ein, wie Volumio es tut, und beim Abziehen wieder aus. Läuft als root, aufgerufen von
#   mdev (/etc/mdev.conf):   -sd[a-z][0-9]* root:disk 0660 */usr/local/sbin/xplorio-usbmount      ($ACTION, $MDEV)
#   udev (/etc/udev/rules.d/99-xplorio-usb.rules):  RUN+="/usr/local/sbin/xplorio-usbmount %k"   ($ACTION)
# install.sh --automount legt beides an und schreibt /etc/xplorio-usbmount.conf:
#   XUSER, XUID, XGID   wem die Dateien auf FAT/exFAT/NTFS gehören
#   MOUNT_BASE          wohin: der Ordner USB in Xplorios Musikordner (…/xplorio/musik/USB), jeder Stick als <Name>
#   MPD_PORT            Xplorios MPD liest danach USB neu ein
# Nur Partitionen an USB, nichts, was schon eingehängt ist oder in /etc/fstab steht. Protokoll: syslog (logger).
PATH=${PATH:+$PATH:}/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
CONF="${XPLORIO_USBMOUNT_CONF:-/etc/xplorio-usbmount.conf}"
[ -r "$CONF" ] && . "$CONF"
[ -n "${MOUNT_BASE:-}" ] || exit 0
DEV="${1:-${MDEV:-}}"
DEV="${DEV##*/}"
ACTION="${ACTION:-add}"
case "$DEV" in sd[a-z]*[0-9]) ;; *) exit 0 ;; esac
SYS="${XPLORIO_SYS:-/sys/class/block}"; MOUNTS="${XPLORIO_MOUNTS:-/proc/mounts}"; FSTAB="${XPLORIO_FSTAB:-/etc/fstab}"   # tests: other places
log() { logger -t xplorio-usbmount "$*" 2>/dev/null || echo "xplorio-usbmount: $*" >&2; }
rescan() {
  [ -n "${MPD_PORT:-}" ] || return 0
  # MPD liest USB neu ein, wenn der Stick fertig ist (im Hintergrund: mdev/udev warten nicht darauf)
  ( sleep 2; if command -v mpc >/dev/null; then mpc -q -h 127.0.0.1 -p "$MPD_PORT" update USB >/dev/null 2>&1
    else printf 'update USB\nclose\n' | nc -w 3 127.0.0.1 "$MPD_PORT" >/dev/null 2>&1; fi ) &
}
# the mount point of this device, if it is mounted below MOUNT_BASE
mountedAt() { awk -v d="/dev/$DEV" -v b="$MOUNT_BASE/" '$1 == d && index($2, b) == 1 { gsub(/\\040/, " ", $2); print $2; exit }' "$MOUNTS"; }

if [ "$ACTION" = remove ]; then
  M=$(mountedAt)
  [ -n "$M" ] || exit 0
  umount -l "$M" 2>/dev/null && rmdir "$M" 2>/dev/null
  log "$DEV abgezogen, $M ausgehängt"
  rescan
  exit 0
fi
[ "$ACTION" = add ] || exit 0

# only USB, only once, not what /etc/fstab already names
case "$(readlink -f "$SYS/$DEV" 2>/dev/null)" in */usb[0-9]*) ;; *) exit 0 ;; esac
grep -q "^/dev/$DEV " "$MOUNTS" && exit 0
INFO=$(blkid "/dev/$DEV" 2>/dev/null)
val() { printf '%s' "$INFO" | sed -n "s/.* $1=\"\\([^\"]*\\)\".*/\\1/p"; }
TYPE=$(val TYPE); LABEL=$(val LABEL); UUID=$(val UUID)
[ -n "$TYPE" ] || exit 0
case "$TYPE" in swap|crypto_LUKS|LVM2_member|linux_raid_member) exit 0 ;; esac
if [ -n "$UUID" ] && grep -Eq "^[[:space:]]*(UUID=$UUID|/dev/$DEV)[[:space:]]" "$FSTAB" 2>/dev/null; then exit 0; fi
if [ -n "$LABEL" ] && grep -Eq "^[[:space:]]*LABEL=$LABEL[[:space:]]" "$FSTAB" 2>/dev/null; then exit 0; fi

# a folder name: the label (as on Volumio), else the device; no "/" and not hidden
NAME=$(printf '%s' "${LABEL:-$DEV}" | tr '/' '_' | sed 's/^\.*//')
[ -n "$NAME" ] || NAME="$DEV"
DIR="$MOUNT_BASE/$NAME"
[ -e "$DIR" ] && ! rmdir "$DIR" 2>/dev/null && DIR="$MOUNT_BASE/$NAME ($DEV)"
mkdir -p "$DIR" || exit 1
OWN="uid=${XUID:-0},gid=${XGID:-0}"
case "$TYPE" in
  vfat)  OPTS="rw,noatime,$OWN,umask=022,utf8,shortname=mixed" ;;
  exfat) OPTS="rw,noatime,$OWN,umask=022" ;;
  ntfs)  TYPE=ntfs3; OPTS="rw,noatime,$OWN,umask=022" ;;
  *)     OPTS="rw,noatime" ;;
esac
if mount -t "$TYPE" -o "$OPTS" "/dev/$DEV" "$DIR" 2>/dev/null || mount -o rw,noatime "/dev/$DEV" "$DIR" 2>/dev/null; then
  log "$DEV ($TYPE${LABEL:+, $LABEL}) eingehängt unter $DIR"
  rescan
else
  rmdir "$DIR" 2>/dev/null
  log "$DEV ($TYPE) ließ sich nicht einhängen"
  exit 1
fi
exit 0
