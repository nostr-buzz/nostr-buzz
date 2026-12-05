#!/usr/bin/env bash
# Run on the recovery host. Read the decrypted tar.gz from standard input.
set -euo pipefail
umask 077
if [[ $# -lt 1 || $# -gt 2 || -t 0 ]]; then
  echo "Usage: age -d -i IDENTITY BACKUP | $0 NEW_SERVICE_DIRECTORY [COMPOSE_PROJECT]" >&2
  exit 2
fi
destination=$1
project=${2:-nostr-buzz-push}
[[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || { echo 'Invalid Compose project name' >&2; exit 2; }
parent=$(dirname -- "$destination")
mkdir -p "$parent"
mkdir -m 700 -- "$destination" || { echo 'Recovery needs a new directory' >&2; exit 1; }
stage=$(mktemp -d "$parent/.restore.XXXXXXXX")
volume=
owned=false
cleanup() {
  local status=$?
  rm -rf -- "$stage"
  if (( status != 0 )); then
    if [[ "$owned" == true ]]; then docker volume rm "$volume" >/dev/null; fi
    rmdir -- "$destination" 2>/dev/null || true
  fi
}
trap cleanup EXIT

# Extract only the regular files in this backup format. Drain and verify the
# gzip stream before touching Docker, including its end-of-stream checksum.
cat > "$stage/archive.gz"
gzip -t "$stage/archive.gz"
python3 - "$stage" <<'PY'
import hashlib
import shutil
import sys
import tarfile
from pathlib import Path

stage = Path(sys.argv[1])
files = {'data/' + f for f in ('nip05.json', 'lightning.json', 'subscriptions.json', 'vapid.json')}
files.update('service/' + f for f in ('server.js', 'spark-invoices.js', 'Dockerfile', 'docker-compose.yml',
                                     '.env', 'package.json', 'package-lock.json'))
# Archives predating wallet messages contain neither the module nor the database.
messages = {'service/received-messages.js', 'data/received.sqlite'}
modules = {'service/' + name for name in ('zap-delivery.js', 'dm-reads.js', 'declarative-push.js',
                                           'web-push-delivery.js', 'social-push.js', 'supporters.js')}
seen = set()
with tarfile.open(stage / 'archive.gz', 'r:gz') as archive:
    for member in archive:
        if member.isdir() and member.name in {'data', 'service'}:
            continue
        if member.name not in files | messages | modules | {'SHA256SUMS'} or member.name in seen or not member.isreg():
            raise SystemExit('Unexpected backup entry')
        seen.add(member.name)
        target = stage / member.name
        target.parent.mkdir(exist_ok=True)
        with archive.extractfile(member) as src, target.open('xb') as dst:
            shutil.copyfileobj(src, dst)
if seen & messages:
    files.update(messages)
if 'service/Dockerfile' in seen:
    dockerfile = (stage / 'service/Dockerfile').read_text()
    files.update(module for module in modules if Path(module).name in dockerfile)
    if 'zap-delivery.js' in dockerfile:
        files.update(messages)
if seen != files | {'SHA256SUMS'}:
    raise SystemExit('Incomplete backup')
sums = dict()
for line in (stage / 'SHA256SUMS').read_text().splitlines():
    digest, name = line.split('  ', 1)
    sums[name] = digest
if set(sums) != files or any(hashlib.sha256((stage / f).read_bytes()).hexdigest() != sums[f] for f in files):
    raise SystemExit('Backup checksum mismatch')
PY

# Read the volume name from the restored Compose config; never seed an active
# or pre-existing volume. The unique label also handles simultaneous restores.
volume=$(cd "$stage/service" && docker compose -p "$project" config --format json |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["volumes"]["push-data"]["name"])')
token=$(basename "$stage")
docker volume create --label "nostr.buzz.restore=$token" --label "com.docker.compose.project=$project" \
  --label com.docker.compose.volume=push-data "$volume" >/dev/null
if [[ "$(docker volume inspect -f '{{index .Labels "nostr.buzz.restore"}}' "$volume")" != "$token" ]]; then
  echo "Volume $volume already exists. Choose a fresh Compose project." >&2
  exit 1
fi
owned=true
COPYFILE_DISABLE=1 tar -C "$stage/data" -cf - . | docker run --rm -i --network none \
  --mount "type=volume,src=$volume,dst=/restore,volume-nocopy" alpine:3.22 \
  sh -ec 'cd /restore; tar -xf -; chown -R 1000:1000 .; chmod 700 .; chmod 600 ./*'

# Docker builds copy these source files as root, then run Node as uid 1000.
chmod 644 "$stage/service/"*
printf '.env\n' > "$stage/service/.dockerignore"
# Replace the empty reserved directory with the complete deployment in one rename.
python3 -c 'import os,sys; os.replace(sys.argv[1], sys.argv[2])' "$stage/service" "$destination"
owned=false
printf 'Restored %s and volume %s. To start:\n  cd %q && docker compose -p %q up -d --build\n' \
  "$destination" "$volume" "$destination" "$project"
