#!/usr/bin/env bash
# Keeps copies of nostr.buzz's nightly server backups on a Mac (README.md, "Off-server copies").
#
#   bash backup-pull.sh --keys      make this Mac's keys and print the two lines the server needs
#   bash backup-pull.sh --install   run every 4 hours and at login (launchd), starting now
#   bash backup-pull.sh             copy the backups this Mac lacks, check each, keep 30 days
#
# Backups are encrypted on the server for ~/.config/nostr-buzz-backup/age-key.txt, which never
# leaves this Mac. Keep a second copy of that file somewhere safe: no backup opens without it.
set -euo pipefail

HOST=${NOSTR_BUZZ_BACKUP_HOST:-buzz-backup@77.216.240.98}
CONF="$HOME/.config/nostr-buzz-backup"
DIR="$HOME/Backups/nostr-buzz"
LOG="$HOME/Library/Logs/nostr-buzz-backup.log"
LABEL=buzz.nostr.backup
KEEP_DAYS=30
NAME='^[0-9]{8}T[0-9]{6}Z\.tar\.age$'
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
umask 077

notify() {
  osascript -e "display notification \"$1\" with title \"nostr.buzz backup\"" 2> /dev/null || true
}

keys() {
  command -v age > /dev/null || brew install age
  mkdir -p "$CONF"
  chmod 700 "$CONF"
  [ -f "$CONF/age-key.txt" ] || age-keygen -o "$CONF/age-key.txt" 2> /dev/null
  [ -f "$CONF/ssh-key" ] || ssh-keygen -q -t ed25519 -N "" -C "nostr-buzz-backup" -f "$CONF/ssh-key"
  echo "Server, /opt/nostr-buzz/secrets/backup-recipients.txt:"
  echo "  $(age-keygen -y "$CONF/age-key.txt")"
  echo "Server, ~buzz-backup/.ssh/authorized_keys:"
  echo "  restrict,command=\"/opt/nostr-buzz/bin/backup-serve.sh\" $(cat "$CONF/ssh-key.pub")"
}

install() {
  [ -f "$CONF/age-key.txt" ] && [ -f "$CONF/ssh-key" ] || { echo "Run --keys first." >&2; exit 1; }
  mkdir -p "$DIR" "$HOME/Library/LaunchAgents" "$(dirname "$LOG")"
  chmod 700 "$DIR"
  cp "$0" "$CONF/backup-pull.sh"
  local plist="$HOME/Library/LaunchAgents/$LABEL.plist"
  cat > "$plist" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$CONF/backup-pull.sh</string></array>
  <key>StartInterval</key><integer>14400</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF
  launchctl bootout "gui/$(id -u)/$LABEL" 2> /dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$plist"
  echo "Installed: every 4 hours and at login. Copies in $DIR, log in $LOG."
}

pull() {
  trap 'notify "Copying the server backup failed. See ~/Library/Logs/nostr-buzz-backup.log"' ERR
  mkdir -p "$DIR"
  rm -f "$DIR"/.*.part
  local remote=(ssh -i "$CONF/ssh-key" -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=20 "$HOST")
  local copied=0 names name newest age_seconds
  names=$("${remote[@]}" list)  # on its own line, so a failed connection stops the run
  for name in $names; do
    [[ "$name" =~ $NAME ]] || continue
    [ -f "$DIR/$name" ] && continue
    "${remote[@]}" "get $name" > "$DIR/.$name.part"
    # Opening it reads every byte, so a damaged or wrongly encrypted file stops here.
    age -d -i "$CONF/age-key.txt" "$DIR/.$name.part" | tar -tf - > /dev/null
    mv "$DIR/.$name.part" "$DIR/$name"
    copied=$((copied + 1))
  done
  find "$DIR" -maxdepth 1 -name '*.tar.age' -mtime +"$KEEP_DAYS" -delete
  newest=$(ls "$DIR" | grep -E "$NAME" | sort | tail -1 || true)
  echo "$(date '+%F %T') copied $copied, newest ${newest:-none}"
  if [ -z "$newest" ]; then
    notify "No server backup has been copied yet."
    return
  fi
  # The server makes one each night, so two days without one means something stopped.
  age_seconds=$(( $(date +%s) - $(date -j -u -f '%Y%m%dT%H%M%SZ' "${newest%.tar.age}" +%s) ))
  if [ "$age_seconds" -gt 172800 ]; then
    notify "The newest server backup is more than two days old."
  fi
}

case "${1:-}" in
  --keys) keys ;;
  --install) install ;;
  "") pull ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac
