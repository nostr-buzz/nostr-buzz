# nostr.buzz push server

Delivers notifications while the app is closed.

Browsers only wake a closed web app for a Web Push message, and a Web Push message has to be sent by a
server. This small Node service does that and nothing else:

1. A device registers its push subscription and the pubkeys it wants to hear about
   (the user's pubkey and the keys of their groups).
2. The server keeps WebSockets open to the device's inbox relays and subscribes to gift wraps
   (kind `1059`) and, optionally, legacy DMs (kind `4`) for those pubkeys.
3. Each new event is forwarded, **still encrypted**, as a Web Push message.
4. The service worker on the device decrypts it and shows the notification.

The server never receives private keys or message text.

## What the server can see

- Which pubkey belongs to which push subscription, and which relays it reads.
- When an encrypted event for that pubkey arrives (not who sent it, not what it says).
- The ids of gift wraps a user published themselves (sent so their own devices are not alerted).
- Links whose preview the app asks for (`/preview`), but not who sent them or in which chat.

## Run it

Needs Node 22 or newer and a disk that survives restarts.

```bash
cd push-server
npm install
npm start
```

Or with Docker:

```bash
docker build -t nostr-buzz-push push-server
docker run -d --restart=always -p 8787:8787 -v nostr-buzz-push:/data nostr-buzz-push
```

Put it behind HTTPS (Caddy, nginx, Fly.io, Railway, Render...). It must be **one always-on process**:
serverless platforms that sleep will miss messages.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port |
| `DATA_DIR` | `./data` | Where subscriptions and the VAPID keys are stored |
| `ALLOWED_ORIGINS` | `*` | Comma separated origins allowed to call the API, e.g. `https://nostr.buzz` |
| `VAPID_SUBJECT` | `https://nostr.buzz` | Contact URL or `mailto:` sent to push services |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | generated | Set both to bring your own keys |
| `TRUST_PROXY` | off | Set to `1` behind a reverse proxy so rate limits use `X-Forwarded-For` |
| `NIP05_DOMAIN` | `nostr.buzz` | Domain of the free NIP-05 names (`name@NIP05_DOMAIN`) |
| `PUBLIC_URL` | `https://` + request host | This server's public address, used in Lightning address callbacks |
| `GITHUB_DISPATCH_TOKEN` | | Optional fine-grained token (this repo, Contents: read and write) so the site republishes names at once |
| `GITHUB_REPO` | `nostr-buzz/nostr-buzz-web` | Repository that receives the `names` dispatch |
| `MAX_SUBSCRIPTIONS` | `50000` | Upper bound on registered devices |
| `TURN_URLS` / `TURN_SECRET` | none | Optional TURN relay for calls (coturn `use-auth-secret`), e.g. `turn:turn.example.com:3478` |

Keep `DATA_DIR/vapid.json`. If the VAPID keys change, every device has to subscribe again.

## Back up the address service

Run `backup.sh` on the machine keeping the backups. It reads the running Linux Compose service over
SSH, validates its persisted JSON files and writes an age-encrypted archive. Each archive includes
the name registry and Spark recipient mappings, invoice and zap-signing keys, push subscriptions
and VAPID keys, plus the deployed source, Docker configuration and private `.env`.

On the backup Mac, install `age` and verify the SSH host key and key-based login. Create an age
identity once and keep a separate offline copy. To take a backup from the repository root:

```bash
umask 077
mkdir -p "$HOME/.config/nostr-buzz"
key="$HOME/.config/nostr-buzz/recovery.agekey"
# For first-time setup only, before any archives have been made:
# age-keygen -o "$key"
push-server/backup.sh root@SOURCE_HOST "$(age-keygen -y "$key")" "$HOME/Documents/nostr-buzz"
```

The configured Mac LaunchAgent `com.nostr-buzz.push-backup` runs daily at 09:00 local time in
the signed-in user's session. The Mac needs network access to the source. The agent uses the
public age recipient. Its schedule is in `~/Library/LaunchAgents/com.nostr-buzz.push-backup.plist`
and its logs are in `~/Library/Logs/nostr-buzz-backup/`. After changing the backup script, copy it
to `~/Library/Application Support/nostr-buzz-backup/backup.sh`. To run the scheduled job on demand:

```bash
launchctl kickstart "gui/$(id -u)/com.nostr-buzz.push-backup"
launchctl print "gui/$(id -u)/com.nostr-buzz.push-backup"
```

## Recover the address service on a new server

Use a Linux host with Docker Engine, the Compose plugin, Python 3, Bash and gzip. Choose a fresh
deployment directory and Compose volume. For a planned move, pause incoming writes, allow pending
updates to flush and take a final backup while the old container is still running. After a crash,
use the latest completed archive. A normal restart reuses the existing Docker volume.

From the backup Mac, replace the archive filename and SSH destination below. The first command
with `age -d` verifies the entire ciphertext before streaming it to the new machine.

```bash
set -o pipefail
archive="$HOME/Documents/nostr-buzz/ARCHIVE.tar.gz.age"
key="$HOME/.config/nostr-buzz/recovery.agekey"
age -d -i "$key" "$archive" > /dev/null &&
  scp push-server/restore.sh root@NEW_HOST:nostr-buzz-restore.sh &&
  age -d -i "$key" "$archive" | ssh root@NEW_HOST 'bash ~/nostr-buzz-restore.sh /opt/nostr-buzz-push'
```

The restore checks each file's SHA-256, seeds the Docker volume, and leaves the new service ready
to start. On the new host, set up the `proxy` Docker network, HTTPS reverse proxy and certificate
for the existing `push.nostr.buzz` hostname. Take the old service offline before enabling the
replacement. In the restored directory run `docker compose -p nostr-buzz-push up -d --build`,
route the push hostname to the new host, and check `/health`, `/names/snapshot` and a known
`/.well-known/lnurlp/<name>`. Preserve the site's existing `.well-known` publishing setup.
Update the SSH destination and verified host key on the backup Mac before the next backup.

The archive covers the address service. Users' wallet recovery phrases are held on their own
devices. Pending zap receipt jobs live in process memory and are lost when that process stops.

## Connect the web app

Build the app with the server's public URL:

```bash
VITE_PUSH_SERVER_URL=https://push.example.com npm run build
```

On GitHub Pages, add a repository variable named `PUSH_SERVER_URL` (Settings → Secrets and variables →
Actions → Variables). The deploy workflow passes it to the build.

Without it the app still shows notifications while it is open in the background, but not when closed.

## TURN relay for calls

Calls connect directly between two devices when they can. On networks where that is not possible
(many mobile carriers), they need a TURN relay. [`turn/`](turn/) has a coturn setup:

```bash
cd push-server/turn
cp turnserver.conf.example turnserver.conf   # set PUBLIC_IP and a long random SECRET
docker compose up -d
```

Then give the push server the same secret and the relay's address, and restart it:

```bash
TURN_SECRET=<the same secret>
TURN_URLS=turn:push.example.com:3478?transport=udp,turn:push.example.com:3478?transport=tcp
```

Open UDP and TCP port 3478 and UDP ports 49160 to 49360. The relay forwards encrypted media and
cannot read it. The example config refuses to relay to private addresses or to the server itself.

## API

All bodies are JSON. `token` is a random 64-hex secret made by the device.

| Route | Body | Purpose |
| --- | --- | --- |
| `GET /health` | | Liveness and counters |
| `GET /vapid` | | `{ key }`, the VAPID public key |
| `GET /ice` | | `{ iceServers }` for calls: STUN, plus short-lived TURN credentials when configured |
| `POST /subscribe` | `{ token, owner, subscription, watch[], relays[], legacy }` | Register or update a device |
| `POST /unsubscribe` | `{ token }` | Remove a device |
| `POST /ignore` | `{ token, ids[] }` | Skip these event ids for the owner's devices (own messages) |
| `POST /notify` | `{ event, relays[] }` | A gift wrap being sent right now: forward it at once (works for relays the server cannot read) |
| `POST /quiet` | `{ ids[] }` | Never forward these event ids (read receipts) |
| `POST /test` | `{ token }` | Send a test notification |
| `GET /preview?url=` | | `{ url, title?, description?, site?, image? }` for a link, so the app never contacts the site itself |
| `GET /preview/image?url=` | | The preview image (PNG, JPEG, GIF, WebP or AVIF, at most 3 MB) |

## Free NIP-05 names

Users can claim one free `name@NIP05_DOMAIN` from Edit profile. Names live in `DATA_DIR/nip05.json`.
Claiming and releasing are signed with the user's key (NIP-98), so nobody else can take or drop a name.

| Method | Body | Purpose |
| --- | --- | --- |
| `GET /.well-known/nostr.json?name=` | | NIP-05 lookup (open to every site); only the asked-for name is returned |
| `GET /nip05/check?name=` | | `{ available, reason? }` |
| `GET /nip05/lookup?pubkey=` | | `{ name }` the key holds, or `null` |
| `POST /nip05/register` | `{ name }` + NIP-98 `Authorization` | Claim a name (replaces the key's old one) |
| `POST /nip05/release` | `{}` + NIP-98 `Authorization` | Give the name back |

NIP-05 does not allow redirects, so `https://NIP05_DOMAIN/.well-known/nostr.json` must be answered by this
server itself. When the site is on GitHub Pages, put the domain behind the same proxy as this server (or a
CDN rule) and send only `/.well-known/nostr.json` here; everything else keeps going to the site.

With Cloudflare (free plan): add the domain to Cloudflare, switch its nameservers at the registrar, keep
the GitHub Pages records proxied (orange cloud), then create a Worker with the route
`nostr.buzz/.well-known/nostr.json*`:

```js
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const upstream = await fetch(`https://push.nostr.buzz/.well-known/nostr.json${url.search}`);
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=60' },
    });
  },
};
```

The app shows the "Get a free name" panel only once this address answers.

## Lightning addresses

A free name is also a Lightning address (LUD-16) once its owner links the built-in wallet (Spark).
Invoices are made straight for that wallet with Spark's `receiverIdentityPubkey`, so sats never pass
through this server. Its own Spark wallet (`DATA_DIR/lightning.json`, keep it) only asks for invoices;
the same file holds the key that signs zap receipts (NIP-57) once a zap is paid.

| Method | Body | Purpose |
| --- | --- | --- |
| `POST /lnaddr/register` | `{ spark }` + NIP-98 | Link the caller's name to their Spark wallet (identity public key) |
| `POST /lnaddr/remove` | `{}` + NIP-98 | Unlink it (the name stays) |
| `GET /lnaddr/lookup?pubkey=` | | `{ name, address }` |
| `GET /.well-known/lnurlp/<name>` | | LNURL-pay descriptor |
| `GET /lnurlp/<name>/callback?amount=&nostr=` | | Invoice for that wallet (whole sats); `nostr` is a zap request |
| `GET /names/snapshot` | | `{ names, lnurlp }` for the site to publish as static files |

The site publishes the snapshot as `/.well-known/nostr.json`, `/.well-known/lnurlp/<name>` and
`/.well-known/names.json` on every deploy, on a `names` repository dispatch (sent by this server when
`GITHUB_DISPATCH_TOKEN` is set) and on a 5-minute schedule.

## Limits

- Relays that only serve gift wraps after NIP-42 AUTH (for example `auth.nostr1.com`) cannot be watched,
  because the server has no key to authenticate with. Keep at least one open inbox relay.
- Push endpoints must belong to Google, Mozilla, Apple or Microsoft push services.
- Relay URLs must be public `wss://` hosts.
- Link previews only fetch public `http(s)` hosts on ports 80 and 443. Every connection and redirect is checked
  against private addresses, pages are read up to 512 KB, and each fetch stops after 6 seconds.
