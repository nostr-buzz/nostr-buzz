# Private Alby Hub deployment

This standalone Compose project runs the official Alby Hub v1.24.8 HTTP image on a Linux Docker host. The admin UI and HTTP API are available at `http://127.0.0.1:18081` on that host. Wallet apps communicate through outbound Nostr relay connections. Keep the Hub on its dedicated Compose bridge and use a private operator connection to host loopback for administration. Use Docker Engine 28 or later with Compose v2 or later for loopback port publishing. [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/#publishing-ports)

| Item | Value |
| --- | --- |
| Project and service | `nostr-buzz-alby-hub` / `hub` |
| Image | `ghcr.io/getalby/hub:v1.24.8@sha256:b8a24a55b733717b45605633e864d92e81f85470d8ce4e2040d3e2e42acad460` |
| Platforms | Linux amd64 and arm64, selected from the pinned image index |
| Linux amd64 manifest | `sha256:a7d08748cb5216b65616ed25c8c554be43acfd5ce34628e20f6152d94d0b6223` |
| Entrypoint | `/bin/main`, using its built-in HTTP server on port 8080 |
| Persistent storage | Host `/opt/nostr-buzz-alby-hub/data` mounted at `/data`. Hub uses `WORK_DIR=/data/albyhub` for SQLite and node state. |
| Restart | `unless-stopped`, with a five-minute graceful shutdown window |

The release image runs as UID 0. Compose drops its Linux capabilities, sets a read-only root filesystem and provides writable storage at `/data` and `/tmp`. The project has its own network and publishes a single IPv4 loopback port. [Official release](https://github.com/getAlby/hub/releases/tag/v1.24.8) · [Release Dockerfile](https://github.com/getAlby/hub/blob/v1.24.8/Dockerfile) · [Upstream Compose configuration](https://github.com/getAlby/hub/blob/v1.24.8/docker-compose.yml)

## Install on the host

Run these commands as root from a checkout containing `alby-hub/compose.yml`. The install directory and data directory are root-owned with mode 0700. Use a rootful Docker engine for the ownership shown here.

```sh
hub=/opt/nostr-buzz-alby-hub
install -d -o root -g root -m 0700 "$hub" "$hub/data"
install -o root -g root -m 0600 alby-hub/compose.yml "$hub/compose.yml"
cd "$hub"
```

For a fresh installation, generate the bootstrap secrets on the host. This block preserves an existing `.env`. Retrieve the values privately from the host or your password manager during setup. Keep the file mode at 0600.

```sh
if [ ! -e .env ]; then
  (
    set -eC
    umask 077
    setup_code=$(openssl rand -hex 32)
    unlock_password=$(openssl rand -hex 32)
    printf 'SETUP_CODE=%s\nAUTO_UNLOCK_PASSWORD=%s\n' "$setup_code" "$unlock_password" > .env
  )
fi
```

- `SETUP_CODE` is required by this Compose file and gates initial setup on the private UI.
- `AUTO_UNLOCK_PASSWORD` is optional. For unattended restarts, enter its exact value as the wallet unlock password during setup. For manual unlocking, omit this variable before first start. Alby stores an enabled auto-unlock password in its database in plaintext. Treat `.env`, the data directory, container inspection, and backups as wallet credentials. To disable an existing auto-unlock, remove the environment value, recreate the container and disable **Settings → Auto Unlock** in the Hub. [Release startup code](https://github.com/getAlby/hub/blob/v1.24.8/service/service.go) · [Auto Unlock settings](https://github.com/getAlby/hub/blob/v1.24.8/frontend/src/screens/settings/AutoUnlock.tsx)
- `RELAY` optionally overrides the release defaults, `wss://relay.getalby.com,wss://relay2.getalby.com`. Supply a comma-separated list of relay URLs. The Hub writes this setting to its database on startup. [Release settings](https://github.com/getAlby/hub/blob/v1.24.8/config/models.go) · [Configuration initialization](https://github.com/getAlby/hub/blob/v1.24.8/config/config.go)

Start from the install directory. Use quiet validation to keep interpolated secrets out of terminal output.

```sh
docker compose config --quiet
docker compose pull hub
docker compose up -d hub
docker compose port hub 8080
curl -fsS http://127.0.0.1:18081/api/info |
  jq '{version, setupCodeRequired, setupCompleted, running, backendType, databaseType, network}'
```

## First launch and recovery

The port check should print `127.0.0.1:18081`. With an empty data directory, `/api/info` should report v1.24.8, SQLite, `setupCodeRequired: true`, `setupCompleted: false`, `running: false`, and an empty backend type. The HTTP service is ready for private setup at this point. The normal **Get Started** flow selects the embedded LDK node on Bitcoin mainnet. **Advanced Setup** lets the operator choose a different supported backend. [Release setup UI](https://github.com/getAlby/hub/blob/v1.24.8/frontend/src/screens/Welcome.tsx) · [Network default](https://github.com/getAlby/hub/blob/v1.24.8/config/config.go)

Complete setup through the private UI. Before funding, encrypt the recovery material to the owner's offline age recipient, transfer the ciphertext off-host, and verify that the owner can decrypt it offline. The LDK recovery phrase alone recovers on-chain funds. When you open channels, keep the required channel backups current and follow Alby's recovery or migration procedure for a funded node. Run a single active copy of that node. [Alby backup and recovery guide](https://guides.getalby.com/user-guide/alby-hub/backups-and-recover)

For maintenance, run `docker compose stop hub` from the install directory and allow shutdown to finish before copying the data directory. Bring the service back with `docker compose up -d hub` and verify `running` in `/api/info` after unlocking. The restart policy brings the HTTP process back after a host reboot. A configured wallet resumes Lightning and NWC service once it unlocks.

## Install the public subwallet provisioner

Enable this override after the operator finishes private Hub setup and recovery backup. It selects open registration for NIP-98 authenticated accounts. The provisioner enforces Alby's three-free-subwallet limit across the Hub. Additional subwallets require a linked paid plan recognized by the provisioner. Use one provisioner instance and preserve its separate SQLite database at `provision-data/provision.sqlite` to retain account bindings.

The existing nginx-proxy for `push.nostr.buzz` must support path routing, serve HTTPS and already be attached to the external Docker network `proxy`. The override routes only `/api/alby/` to `provision:18082`, preserving the prefix for the signed URL. The public handlers are `POST /api/alby/create`, `/api/alby/status` and `/api/alby/revoke`. The allowed browser origin is `https://nostr.buzz`. Hub administration stays on the host's loopback port. Only the provisioner joins both the proxy network and the Hub's private bridge. [nginx-proxy path routing](https://github.com/nginx-proxy/nginx-proxy/blob/main/docs/README.md#path-based-routing)

Run as root from the repository root. Stage the five image inputs in a dedicated build context. Installation secrets, backups and SQLite files belong outside that context.

```sh
hub=/opt/nostr-buzz-alby-hub
install -d -o root -g root -m 0700 "$hub/alby-hub"
install -d -o 1000 -g 1000 -m 0700 "$hub/credentials" "$hub/provision-data"
install -m 0644 alby-hub/Dockerfile alby-hub/package.json alby-hub/package-lock.json \
  alby-hub/http.mjs alby-hub/provision.mjs "$hub/alby-hub/"
install -o root -g root -m 0600 alby-hub/provision.compose.yml alby-hub/renew-token.py "$hub/"
install -m 0644 alby-hub/alby-hub-renew.service alby-hub/alby-hub-renew.timer /etc/systemd/system/
cd "$hub"
docker network inspect proxy --format '{{.Name}}'
docker compose -f compose.yml -f provision.compose.yml config --quiet
docker compose -f compose.yml -f provision.compose.yml build provision
```

### Enable token renewal and start the provisioner

The host needs Python 3.8+ and systemd. Keep the matching `AUTO_UNLOCK_PASSWORD` in the root-owned, mode-0600 installation `.env`. The renewal service reads this file using systemd's environment-file syntax. The hex values generated above work in both systemd and Compose. Hub must already be running and unlocked for its `POST /api/unlock` endpoint to issue a JWT.

```sh
systemctl daemon-reload
systemctl start alby-hub-renew.service
stat -c '%u:%g %a %n' credentials credentials/hub.jwt
systemctl enable --now alby-hub-renew.timer
docker compose -f compose.yml -f provision.compose.yml up -d --no-build provision
systemctl list-timers alby-hub-renew.timer
```

The expected owner is `1000:1000`, with mode `700` for the directory and `400` for the JWT. Renewal requests a 48-hour **full** Hub JWT over host loopback. Full permission is required to create and update isolated apps. Treat this credential as a Hub administrator secret. The timer runs daily and catches up after downtime. Failed attempts retry after 15 minutes and retain the previous token until its original expiry. Check `journalctl -u alby-hub-renew.service` for failures. [Hub unlock and permissions](https://github.com/getAlby/hub/blob/v1.24.8/http/http_service.go)

The container runs as UID/GID 1000 with a read-only root filesystem. It sees the credentials directory read-only and its own state directory read-write. The host atomically replaces `credentials/hub.jwt`. The provisioner reads the current file for each Hub request. The Hub password, setup code, Hub data directory and Docker socket stay outside the provisioner.

### Verify routing without creating a wallet

These requests exercise the public path and authentication guard. Expect HTTP 204 from the preflight and 401 from the unsigned status request.

```sh
curl -sS -o /dev/null -w '%{http_code}\n' -X OPTIONS \
  -H 'Origin: https://nostr.buzz' https://push.nostr.buzz/api/alby/status
curl -sS -o /dev/null -w '%{http_code}\n' -H 'Content-Type: application/json' \
  -d '{}' https://push.nostr.buzz/api/alby/status
```

To withdraw public enrollment and leave the private wallet running, use `docker compose -f compose.yml -f provision.compose.yml stop provision`. To suspend renewal as well, run `systemctl disable --now alby-hub-renew.timer` and `systemctl stop alby-hub-renew.service`. Existing JWTs expire at their issued expiry time.
