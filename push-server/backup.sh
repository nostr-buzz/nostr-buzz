#!/usr/bin/env bash
# Run on the backup machine. Only ciphertext is written to its destination.
set -euo pipefail
umask 077
if [[ $# != 3 ]]; then
  echo "Usage: $0 SSH_HOST AGE_RECIPIENT BACKUP_DIRECTORY" >&2
  exit 2
fi
host=$1 recipient=$2 destination=$3
mkdir -p "$destination"
file="$destination/nostr-buzz-push-$(date -u +%Y%m%dT%H%M%SZ).tar.gz.age"
partial=$(mktemp "$destination/.backup.XXXXXXXX")
trap 'rm -f -- "$partial"' EXIT

ssh -T -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 \
  -o ConnectionAttempts=3 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
  -- "$host" bash -s <<'SNAPSHOT' | age -r "$recipient" > "$partial"
set -euo pipefail
umask 077
id=$(docker ps -q --filter label=com.docker.compose.project=nostr-buzz-push --filter label=com.docker.compose.service=push)
[[ -n "$id" && "$id" != *$'\n'* ]] || { echo 'Expected one running push service' >&2; exit 1; }
deployment=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$id")
stage=$(mktemp -d /dev/shm/nostr-buzz.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/service" "$stage/data"
for f in Dockerfile package.json package-lock.json server.js spark-invoices.js received-messages.js docker-compose.yml .env; do
  cp -- "$deployment/$f" "$stage/service/$f"
done
if grep -Fq zap-delivery.js "$stage/service/Dockerfile"; then
  cp -- "$deployment/zap-delivery.js" "$stage/service/zap-delivery.js"
fi
if grep -Fq dm-reads.js "$stage/service/Dockerfile"; then
  cp -- "$deployment/dm-reads.js" "$stage/service/dm-reads.js"
fi
# The service writes each independent JSON store by atomic rename. Read only
# the committed files, never a temporary file being written or a stale backup.
docker exec "$id" tar -C /data -cf - nip05.json lightning.json vapid.json subscriptions.json |
  tar -C "$stage/data" -xf -
# VACUUM INTO produces a consistent database snapshot including committed WAL pages.
docker exec "$id" node --input-type=module -e '
  import { DatabaseSync } from "node:sqlite";
  import { createReadStream, mkdtempSync, rmSync } from "node:fs";
  import { pipeline } from "node:stream/promises";
  process.umask(0o077);
  const tmp = mkdtempSync("/tmp/received-backup-");
  try {
    const db = new DatabaseSync("/data/received.sqlite", { readOnly: true });
    db.exec("PRAGMA busy_timeout=10000");
    db.prepare("VACUUM INTO ?").run(tmp + "/snapshot");
    db.close();
    await pipeline(createReadStream(tmp + "/snapshot"), process.stdout);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
' > "$stage/data/received.sqlite"
cd "$stage"
python3 - <<'PY'
import json
from pathlib import Path

def read(name):
    return json.loads((Path('data') / name).read_bytes())

keys = read('lightning.json')
push = read('vapid.json')
if not (isinstance(read('nip05.json')['names'], dict)
        and isinstance(read('subscriptions.json'), list)
        and keys['mnemonic'] and len(bytes.fromhex(keys['zapKey'])) == 32
        and push['publicKey'] and push['privateKey']):
    raise SystemExit('Incomplete push service data')
PY
sha256sum data/* service/* service/.env > SHA256SUMS
tar -cf - SHA256SUMS data service | gzip -c
SNAPSHOT

# Publish atomically, without replacing an older archive or keeping a partial transfer.
mv -n "$partial" "$file"
[[ ! -e "$partial" ]] || { echo 'Backup filename already exists' >&2; exit 1; }
echo "$file"
