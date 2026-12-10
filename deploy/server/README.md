# nostr.buzz server

Everything nostr.buzz runs lives on one Ubuntu 24.04 host: the website, the push server, the
wallet host, calls, meetings and TURN. Cloudflare only holds DNS, with every record set to
**DNS only** (no proxy, no Workers).

- IPv4 `77.216.240.98`, IPv6 `2a02:c207:2383:3432::1`
- Everything is one compose project, `nostr-buzz`, in `/opt/nostr-buzz`.

## What runs where

| Service | Listens on | Public route |
| --- | --- | --- |
| `edge` (Caddy 2.11 + layer4) | host :80, :443 TCP and UDP (HTTP/3) | all of the below, with automatic certificates |
| website (files) | served by `edge` | `https://nostr.buzz`, `www` redirects to it |
| `push` | 127.0.0.1:8787 | `https://push.nostr.buzz/`, plus `nostr.buzz/.well-known/nostr.json` and `/.well-known/lnurlp/*` |
| `wallet-host` | 127.0.0.1:8788 | `https://push.nostr.buzz/wallet-host/` |
| `broker` | 127.0.0.1:8789 | `/.well-known/concord/av`, `/api/meetings` |
| `sfu` (LiveKit, calls) | 127.0.0.1:7880, media 7881/tcp 7882/udp | `/rtc` |
| `meeting-sfu` (LiveKit, meetings and rooms) | 127.0.0.1:7890, media 7891/tcp 7892/udp | `/meeting-sfu/rtc` |
| `turn` (coturn) | 3478 UDP and TCP, relays 49160 to 49360/udp | `turn.nostr.buzz`: 3478, and TURN over TLS on 443 |

Port 443 is shared: Caddy's layer4 listener sends connections for `turn.nostr.buzz` to coturn
(TLS ends in Caddy, coturn gets plain TURN over TCP) and everything else to the web server.
If the push server is down, NIP-05 names and Lightning addresses are answered from the
snapshot built into the website.

## Layout

```
/opt/nostr-buzz/
  compose.yaml  Caddyfile  .env (MEDIA_IP)
  edge/ push/ calls/ wallet-host/source/   build contexts
  secrets/      push.env, turnserver.conf, livekit.keys, meetings.keys, wallet.key (never in git)
  data/         push/ wallet-host/ calls/ caddy/ caddy-config/ site.git/ server.git/
  bin/          bootstrap.sh, site-update.py, server-update.py, backup.sh, backup-serve.sh
  backups/      one folder per night, 14 kept
  offsite/      the same nights, encrypted, for the off-server copy
  archive/      old-host-20261210.tar.gz: everything the previous host had (stale keys included)
/srv/nostr-buzz/site/
  releases/<release>-<commit>/   current -> releases/...
```

Owners matter: `data/push` and `data/wallet-host` belong to 1000, `data/calls` and the LiveKit keys
to 10001, `wallet.key` is 1000 with mode 0400, and `turnserver.conf` is root:65533 with mode 0640
(coturn runs as nobody:nogroup). coturn refuses to start if it cannot read its config, because its
defaults would be an open relay.

## DNS (Cloudflare, DNS only)

| Name | Records |
| --- | --- |
| `nostr.buzz`, `www.nostr.buzz`, `push.nostr.buzz` | A `77.216.240.98`, AAAA `2a02:c207:2383:3432::1` |
| `turn.nostr.buzz` | A `77.216.240.98` |

## Website releases

The Release workflow pushes each website build as one commit on the repository's `site`
branch. `nostr-buzz-site.timer` runs `bin/site-update.py` every minute: it checks the branch with
`git ls-remote`, installs a new build into `releases/`, precompresses it (brotli and gzip), keeps
the hashed `/assets` files of the last 3 builds so open tabs still load their chunks, and switches
`current` in one rename. Six builds stay on disk.

- Watch: `journalctl -u nostr-buzz-site -n 20`
- Reinstall the newest build: `python3 /opt/nostr-buzz/bin/site-update.py --force`
- Roll back: stop the timer first, or it puts the newest build back within a minute.
  ```
  systemctl stop nostr-buzz-site.timer
  cd /srv/nostr-buzz/site && ln -s releases/<older> current.new && mv -T current.new current
  ```
  Start the timer again once main has the fix.

## Service updates

Every commit on main updates the server once its tests pass; nothing is copied by hand. The
website commit on `site` carries a `Source: <commit>` line, and `nostr-buzz-server.timer` runs
`bin/server-update.py` every minute: it fetches that commit and compares each part's files with
what runs here. Only parts that differ are touched:

| Part | Files in the repository | What happens |
| --- | --- | --- |
| `scripts` | `deploy/server/*.sh`, `*.py` | copied to `bin/`; `bootstrap.sh` runs again if it changed |
| `compose` | `deploy/server/compose.yaml` | checked with `docker compose config`, then every service follows it |
| `edge`, `push`, `broker`, `wallet-host` | `deploy/server/edge/`, `push-server/`, `deploy/calls/`, the wallet files | new image built beside the running one, swapped in, kept once healthy |
| `sfu`, `meeting-sfu`, `turn` | `deploy/calls/*livekit.yaml`, `deploy/server/turnserver.conf` | restarted with the new config |
| `caddy` | `deploy/server/Caddyfile` | validated, then reloaded without dropping connections |

A part that is not healthy within three minutes gets its previous image and files back; the
other parts still update. The result is at `https://push.nostr.buzz/deploy.json`, and the
Release workflow's "Server live" job fails if the server kept a previous version. A commit is
tried once; the next commit, or `--force`, tries again. Backups and updates never overlap.

- Watch: `journalctl -u nostr-buzz-server -n 50`
- See what the newest commit would change: `python3 /opt/nostr-buzz/bin/server-update.py --dry-run`
- Try the last commit again: `python3 /opt/nostr-buzz/bin/server-update.py --force`
- Roll back: `systemctl stop nostr-buzz-server.timer`, then
  `python3 /opt/nostr-buzz/bin/server-update.py --commit <older full commit id>`. Start the timer
  again once main has the fix.
- Files edited by hand on the server are replaced by the repository's version at the next commit.
- Try a branch before merging: `systemctl stop nostr-buzz-server.timer`, then
  `server-update.py --commit <full commit id>`. Starting the timer again puts main back within a minute.

## Everyday work

Run these in `/opt/nostr-buzz`. Restarting `push`, `broker` or an SFU drops live calls and delays
notifications for a few seconds, so pick a quiet moment.

- Status: `docker compose ps`; logs: `docker compose logs -f --tail 50 <service>`
- Changes go through a commit on main (see "Service updates"). Caddy reloads keep connections;
  signaling websockets get 30 minutes to move over.
- Health: `curl https://push.nostr.buzz/health`; the push-health workflow checks it on GitHub.

## Backups

`nostr-buzz-backup.timer` runs `bin/backup.sh` at 03:30 UTC. Each service pauses for a moment
while its folder is archived, so SQLite files are consistent. One folder per night holds
`push`, `wallet-host`, `calls`, `caddy` and `config` (compose file, Caddyfile and secrets);
14 nights are kept.

The wallet host's data and `wallet.key` together control hosted Spark wallets, so the backups
are as private as the keys.

### Off-server copies

Each night `backup.sh` also writes `offsite/<time>.tar.age`: that night's folder, encrypted with
[age](https://age-encryption.org) for the public keys in `secrets/backup-recipients.txt`. The
private key stays on the Mac that keeps the copies, so neither the server nor anyone who reaches
the files can open them. The Mac fetches them as the user `buzz-backup`, whose SSH key can only
run `bin/backup-serve.sh` (list and fetch those files, nothing else).

On the Mac (`deploy/server/backup-pull.sh`):

1. `bash backup-pull.sh --keys` makes the Mac's keys and prints two lines. Add the first to
   `secrets/backup-recipients.txt` and the second to `/var/lib/buzz-backup/.ssh/authorized_keys`
   (owned by buzz-backup, mode 0600).
2. `bash backup-pull.sh --install` runs it every 4 hours and at login. Each new night lands in
   `~/Backups/nostr-buzz/`, is opened once to check it, and is kept 30 days. A notification shows
   if a copy fails or the newest one is more than two days old. Log: `~/Library/Logs/nostr-buzz-backup.log`.

Keep a second copy of `~/.config/nostr-buzz-backup/age-key.txt` somewhere safe, such as a
password manager: no copy opens without it.

Restore from the Mac: `age -d -i ~/.config/nostr-buzz-backup/age-key.txt <file> | tar -xf -`
gives that night's folder; copy the archive you need to the server and restore it as below.

Restore a service: `docker compose stop <service>`, unpack its archive over `data/`, then
`docker compose start <service>`.

## Security

- Firewall (ufw): 22, 80, 443 TCP and UDP, 3478 TCP and UDP, 49160 to 49360/udp. LiveKit's media
  ports are published by Docker.
- Every service listens on 127.0.0.1 behind Caddy, except media and TURN.
- Containers drop all capabilities, run with `no-new-privileges` and, where they can, a read-only
  filesystem and a fixed user.
- Caddy keeps no access logs. It strips cookies and sets `X-Real-IP` toward every service, and
  sends HSTS, `nosniff` and `frame-ancestors 'self'`.
- Security updates install themselves (unattended-upgrades). Docker updates are left for a
  planned moment.
- SSH takes keys only (`/etc/ssh/sshd_config.d/00-nostr-buzz.conf`), once root has a key in
  `authorized_keys`. The host saw about 3,500 password guesses a day before this.
- fail2ban blocks an address after 5 failed sign-ins in 10 minutes: an hour at first, up to a week
  when it keeps coming back. `fail2ban-client status sshd` lists who is blocked, and
  `fail2ban-client set sshd unbanip <ip>` lets one back in. Locked out of SSH altogether: the
  hosting provider's web console still works.

## Fresh install

1. `bash bootstrap.sh` as root: Docker, firewall, folders, timers.
2. Copy `compose.yaml`, `Caddyfile`, `edge/Dockerfile`, the scripts into `bin/` and the build
   contexts into place, and write `.env` with `MEDIA_IP=<public IPv4>`.
3. Put the secrets in `secrets/` with the owners above. `turnserver.conf` is this folder's file
   plus a `static-auth-secret=` line.
4. `docker compose up -d --build`, then `bash bin/bootstrap.sh` again: with the secrets in place it
   starts the timers for the website, the services and the backups.
