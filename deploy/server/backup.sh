#!/usr/bin/env bash
# Nightly backup of nostr.buzz state, run by nostr-buzz-backup.timer.
# Each service pauses for a moment while its folder is copied, so its SQLite files are consistent.
# Restore: stop the service, unpack the archive over /opt/nostr-buzz/data, start it again.
set -euo pipefail
umask 077

ROOT=/opt/nostr-buzz
KEEP_DAYS=14

# Never during an update: server-update.py holds this lock while it works.
exec 9> "$ROOT/data/.deploy.lock"
flock 9

DEST="$ROOT/backups/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$DEST"
cd "$ROOT"

snapshot() { # <service> <folder under data/> [tar options]
  local id service=$1 dir=$2
  shift 2
  id=$(docker compose ps -q "$service" 2> /dev/null || true)
  if [ -n "$id" ] && [ "$(docker inspect -f '{{.State.Status}}' "$id")" = running ]; then
    docker pause "$id" > /dev/null
    tar -C "$ROOT/data" -czf "$DEST/$dir.tar.gz" "$@" "$dir" || { docker unpause "$id" > /dev/null; return 1; }
    docker unpause "$id" > /dev/null
  else
    tar -C "$ROOT/data" -czf "$DEST/$dir.tar.gz" "$@" "$dir"
  fi
}

snapshot push push
snapshot wallet-host wallet-host
snapshot broker calls
snapshot relay relay
# The files themselves are not copied: the app uploads each one to other Blossom servers too.
snapshot media media --exclude=media/blobs
tar -C "$ROOT/data" -czf "$DEST/caddy.tar.gz" caddy
tar -C "$ROOT" -czf "$DEST/config.tar.gz" secrets compose.yaml Caddyfile .env relay media status imgcache

for archive in "$DEST"/*.tar.gz; do
  tar -tzf "$archive" > /dev/null
done

# An encrypted copy for off the server (README.md, "Off-server copies"): only the keys listed in
# backup-recipients.txt open it, and none of them is on this server.
if [ -s "$ROOT/secrets/backup-recipients.txt" ]; then
  name="$(basename "$DEST").tar.age"
  tar -C "$ROOT/backups" -cf - "$(basename "$DEST")" \
    | age -R "$ROOT/secrets/backup-recipients.txt" -o "$ROOT/offsite/.$name"
  chgrp buzz-backup "$ROOT/offsite/.$name"
  chmod 0640 "$ROOT/offsite/.$name"
  mv "$ROOT/offsite/.$name" "$ROOT/offsite/$name"
fi

find "$ROOT/backups" "$ROOT/offsite" -mindepth 1 -maxdepth 1 -mtime +"$KEEP_DAYS" -exec rm -rf {} +
echo "backup: $DEST ($(du -sh "$DEST" | cut -f1))"
