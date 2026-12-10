#!/usr/bin/env bash
# The only command the off-server backup key can run: it is forced for the user buzz-backup in
# ~buzz-backup/.ssh/authorized_keys (README.md, "Off-server copies").
#   list        names of the encrypted nightly backups
#   get <name>  one of them
# The files are encrypted for keys the server does not hold.
set -euo pipefail
cd /opt/nostr-buzz/offsite

case "${SSH_ORIGINAL_COMMAND:-}" in
  list)
    find . -maxdepth 1 -name '[0-9]*.tar.age' -printf '%f\n' | sort
    ;;
  "get "*)
    name=${SSH_ORIGINAL_COMMAND#get }
    if [[ ! "$name" =~ ^[0-9]{8}T[0-9]{6}Z\.tar\.age$ ]] || [ ! -f "$name" ]; then
      echo "no such backup" >&2
      exit 1
    fi
    cat -- "$name"
    ;;
  *)
    echo "usage: list | get <name>" >&2
    exit 2
    ;;
esac
