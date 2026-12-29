# nostr.buzz push server

This service delivers notifications for encrypted DMs, incoming zaps, likes and new followers, manages nostr.buzz names and Lightning
addresses, and provides the preview and call endpoints listed below.

Web Push wakes the app for an encrypted DM in four steps.

1. A device registers its push subscription and the pubkeys it wants to hear about
   (the user's pubkey and the keys of their groups).
2. The server keeps WebSockets open to the device's inbox relays and subscribes to gift wraps
   (kind `1059`) and, optionally, legacy DMs (kind `4`) for those pubkeys.
3. After a brief delivery delay, the server checks the envelope against that account’s read acknowledgments before forwarding it, still encrypted.
4. The service worker checks again before displaying a queued message. It can match the envelope even when an extension holds the decryption key.

DM decryption keys and DM plaintext stay on the recipient's devices.

### Read state across installations

Opening a chat or marking it read updates the account even on a device with notifications disabled. A NIP-98 signature for `POST /dm-read/session` grants a 30-day credential limited to read state. Devices exchange opaque conversation references, read timestamps and envelope IDs at `POST /dm-read/sync`. Configure `PUBLIC_URL` or `VIRTUAL_HOST` to match the public push origin. Per-account read markers are merged monotonically in the backed-up SQLite database. Envelope acknowledgments expire after three days, while Web Push retains a DM for up to 30 minutes. Active devices check on focus and periodically, and retry offline reads on reconnect. Peer-facing read receipts use the device’s own privacy setting.

### Social notifications

A device opts in by including up to eight public `wss://` URLs in `socialRelays` at registration. An empty list disables likes and follows on that device. The server checks signed reactions against the author of the referenced post and watches signed contact lists for new followers. Registering a device does not announce past activity. Social alerts expire after five minutes.

When a device displays a like or emoji reaction, it can acknowledge the **kind-7 event ID** through the existing read session. Send `POST /dm-read/sync` with `Authorization: Bearer <read-session token>` and `{"rooms":[],"events":["<reaction ID>"]}`. The bearer identifies the recipient account. Each batch accepts up to 128 lowercase 64-hex IDs. Another installation of that account can check one with `{"rooms":[],"events":[],"check":"<reaction ID>"}` and read the response’s `read` boolean. Exact acknowledgments persist in SQLite for three days. Other reactions to the same post remain eligible for delivery.

To reconcile a badge across devices, send `{"rooms":[],"events":[],"checks":["<reaction ID>","<another ID>"]}` to the same endpoint. The response includes `seen` only when the request includes `checks`. It lists the distinct IDs already acknowledged by the authenticated account, in request order. An empty batch or a batch with no matches returns `"seen":[]`. Checking an ID does not mark it read. A request can combine `checks` with `check` and with new acknowledgments in `events`, which are visible in the response. Invalid IDs or more than 128 entries in `checks` return HTTP 400 before any writes.

The server gives each verified reaction 1.5 seconds for a foreground read to arrive. A duplicate relay copy shares the original deadline. Before each endpoint handoff, including retries, the server rechecks the account’s read, the current subscription and the event’s remaining lifetime. A missing acknowledgment or unavailable read lookup leaves a fresh reaction eligible. After a transport failure the server can retry after 2, 10 and 30 seconds, within the original five-minute window. Accepted handoffs are deduplicated across restarts per endpoint, owner and event. A read received after provider handoff can be checked by the device before display.

Delayed, queued and in-flight reactions share a cap of 2,048 endpoint deliveries within the social limit of 4,096. Waiting reactions occupy no sending slots. Up to 12 of the 16 social sends may be reactions, leaving capacity for follows. DMs, urgent calls and zaps use their existing delivery paths.

### Incoming zap push

Devices can include two optional fields in their existing `POST /subscribe` registration.

| Field | Value |
| --- | --- |
| `zapIssuers` | Up to four lowercase, 64-character hex `nostrPubkey` values from the recipient's selected Lightning address providers. An omitted or empty list turns off zap push. |
| `zapRelays` | Up to eight public `wss://` receipt relays. An omitted list uses the service's receipt publication relays. An empty list turns off zap push. |

Re-registering the same token replaces its settings. A device can use `/unsubscribe` or
send `enabled: false` to `/subscribe` to disable all push. Existing registrations remain
DM-only until they supply issuers. DM and group watches use only the existing `relays` list.
Zap watches use kind `9735`, the selected signers and the account's own `p` tag.

The service verifies the receipt signature, recipient and issuer before sending it to
each eligible device. A new or reconnected relay subscription catches up on at most 32
receipts from the past five minutes. The same age check applies to live events, with
60 seconds of clock skew allowed for future timestamps. Small receipts use `{t:'e',e}`.
Receipts over the 3,400-byte inline payload limit use `{t:'r',id,r}` with the relay that
supplied the event. The push subscription file keeps the last 64 successful receipt IDs
per participating device for restart deduplication.

The nostr.buzz Lightning provider publishes to the zap request's receipt relays and to
relay.ditto.pub, relay.damus.io, nos.lol, relay.primal.net and relay.dreamith.to.
If a device selects this provider and its receipt relays have no overlap with those
destinations, the server also watches relay.dreamith.to for receipts.

## What the server can see

- Which pubkey belongs to which push subscription, and which relays it reads.
- When an encrypted event arrives and the pubkeys on its outer envelope.
- For zap notifications, the chosen provider pubkeys and public receipt events on the selected relays.
- The ids of gift wraps a user published themselves (sent so their own devices are not alerted).
- Links whose preview the app asks for (`/preview`), but not who sent them or in which chat.
- For a Lightning address, its Nostr owner, linked Spark identity, requested amount, issued invoice
  and payment status. The server receives LNURL comments and signed zap requests in plaintext,
  encrypts the stored wallet messages, and can decrypt them for the authenticated history lookup.
  A public zap receipt includes the signed zap request and its comment.
  For the designated support address, the public leaderboard also shows settled ordinary
  Lightning contributions as Anonymous. Its LNURL descriptor explains when a comment is public.
- For outgoing payments, the service receives the message the sender chose to share, its payment
  hash and an optional Spark transfer ID. Wallet readers such as Alby Go can display the message
  through a hosted connection with history access. Device-private notes stay on the device.

## Run it

Needs Node 22.13 or newer and a disk that survives restarts.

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
| `DATA_DIR` | `./data` | Persistent directory for subscriptions, service keys, names and the wallet receipt database |
| `ALLOWED_ORIGINS` | `*` | Comma separated origins allowed to call the API, e.g. `https://nostr.buzz` |
| `VAPID_SUBJECT` | `https://nostr.buzz` | Contact URL or `mailto:` sent to push services |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | generated | Set both to bring your own keys |
| `APNS_KEY` / `APNS_KEY_ID` / `APNS_TEAM_ID` | off | Notifications for the iPhone app (`ios/README.md`) |
| `FCM_KEY` | off | Calls that ring in the Android app (`android/README.md`) |
| `TRUST_PROXY` | off | Set to `1` behind a reverse proxy so rate limits use `X-Forwarded-For` |
| `NIP05_DOMAIN` | `nostr.buzz` | Domain of the free NIP-05 names (`name@NIP05_DOMAIN`) |
| `PUBLIC_URL` | `https://` + request host | This server's public address, used in Lightning address callbacks |
| `WALLET_HOST_HISTORY_PUBKEY` | disabled | Admin-pinned 64-character lowercase hex Nostr **public** key for the two wallet-host message routes |
| `MAX_SUBSCRIPTIONS` | `50000` | Upper bound on registered devices |
| `TURN_URLS` / `TURN_SECRET` | none | Optional TURN relay for calls (coturn `use-auth-secret`), e.g. `turn:turn.example.com:3478` |

Keep `DATA_DIR/vapid.json`. If the VAPID keys change, every device has to subscribe again.

## Back up the address service

Run `backup.sh` on the machine keeping the backups. It reads the running Linux Compose service over
SSH, validates its persisted JSON files and writes an age-encrypted archive. Each archive includes
the name registry and Spark recipient mappings, invoice and zap-signing keys, push subscriptions
and VAPID keys, a consistent SQLite snapshot of wallet messages and pending settlement and
delivery jobs, plus the deployed source, Docker configuration and private `.env`.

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
devices. The service resumes pending payment checks from the restored database. Older archives restore with their original source and contain no wallet messages.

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

### TURN on port 443

Some networks let nothing out but HTTPS on port 443, so calls there fail even with the relay on
3478. coturn can also take TLS on port 443; the app needs no change, only one more URL:

```bash
TURN_URLS=turn:push.example.com:3478?transport=udp,turn:push.example.com:3478?transport=tcp,turns:turn.example.com:443?transport=tcp
```

Port 443 must be free on the address the relay listens on. A web server usually holds 443 on
every address of its machine, so either:

- give the relay its own IPv4 address (a second address on the same machine, with the web
  server's 443 bound to the first address only), or a small machine of its own; or
- put a TLS router on 443 that sends the relay's name (SNI) to coturn and everything else to the
  web server, passing client addresses on with the PROXY protocol. This touches every site behind
  that web server.

Then point `turn.example.com` at that address, get a certificate for it, mount it (see
`turn/docker-compose.yml`), switch the TLS lines on in `turnserver.conf`, open TCP 443 to the
relay, and add the `turns:` URL above. To check it, start a call with
`iceTransportPolicy: 'relay'` and only the `turns:` URL: the selected candidate pair should show
`candidateType` `relay` with `relayProtocol` `tls`.

## API

All bodies are JSON. `token` is a random 64-hex secret made by the device.

| Route | Body | Purpose |
| --- | --- | --- |
| `GET /health` | | Liveness and counters. `push` lists, per kind (`urgent` call signals, `message`, `zap`), how long recent pushes waited here (`waitMs`) and how long the push provider took to accept them (`providerMs`). `retried` counts quick second and third attempts made for call invitations. Durations and counts only |
| `GET /vapid` | | `{ key }`, the VAPID public key |
| `GET /ice` | | `{ iceServers }` for calls: STUN, plus short-lived TURN credentials when configured |
| `POST /subscribe` | `{ token, owner, subscription, watch[], relays[], legacy, socialRelays? }` | Register or update a device |
| `POST /unsubscribe` | `{ token }` | Remove a device |
| `POST /handled` | `{ token, owner, id }` | Skip an envelope already handled by this foreground device during the delivery delay |
| `POST /ignore` | `{ token, ids[] }` | Skip these event ids for the owner's devices (own messages) |
| `POST /call-seen` | `{ address, id, result }` | The Android app got this call and rang, or why it didn't. Without it the call is sent again after 2.5, 6 and 12 seconds. `appCalls` in `/health` counts the results |
| `POST /call-state` | `{ reply, had }` | The caller waits up to 20 seconds for a state other than `had`: `ringing`, `busy` or `declined`. `reply` is the random hex it sent with `/notify` |
| `POST /call-address` | `{ from, to }` | The Android app's address at Google changed while its page was closed |
| `POST /notify` | `{ event, relays[], call?, reply? }` | A gift wrap being sent right now: forward it at once (works for relays the server cannot read). `call: "offer"` marks a call invitation; with `DECLARATIVE_PUSH_URL` set (the app's address), Safari devices get it as Declarative Web Push with a plain "Incoming call" the system shows if the app's worker does not |
| `POST /quiet` | `{ ids[] }` | Never forward these event ids (read receipts) |
| `POST /remind` | `{ token, id, at }` or `{ token, id, cancel: true }` | Wake this device at `at` (ms) with `{ t: "m", i: id }`. The id is 32 random hex; the reminder's text stays on the device. Up to 100 per device, up to 400 days ahead |
| `POST /test` | `{ token, call?, lockScreen?, id? }` | Send a test notification. With `call: true`, `lockScreen: true` and a 32-hex-digit test ID, schedule it in 10 seconds and return `delaySeconds`. |
| `GET /preview?url=` | | `{ url, title?, description?, site?, image? }` for a link, so the app never contacts the site itself |
| `GET /preview/image?url=` | | The preview image (PNG, JPEG, GIF, WebP or AVIF, at most 3 MB) |
| `GET /favicon/<host>` | | A site's small icon, read from its front page and kept a week, so the app never contacts the site itself |
| `GET /card/<link>.png` | | The picture of a shared link (`npub1…`, `nevent1…`, `naddr1…`, `name@site`): author, words and logo, 1200 x 630 |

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

On `nostr.buzz`, `/.well-known/nostr.json` and `/.well-known/lnurlp/*` are proxied to
this server ([deploy/server/Caddyfile](../deploy/server/Caddyfile)). While it is down, the
snapshot built into the website answers instead.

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
| `GET /lnurlp/<name>/callback?amount=&comment=&nostr=` | | Invoice for that wallet (whole sats); `nostr` is a zap request |
| `GET /lnurlp/<name>~public/callback?amount=&comment=&nostr=` | | Invoice for the support wallet using its public-comment metadata |
| `GET /names/snapshot` | | `{ names, lnurlp }` for the site to publish as static files |

The descriptor advertises a LUD-12 maximum of 140 Unicode code points. A normal invoice commits
to the exact descriptor metadata bytes. A zap invoice commits to the exact decoded, signed zap
request bytes. Its receipt publishes that same request, including its public zap comment. A separate
LNURL comment on a signed zap stays private to the history lookup. On the designated support address,
the versioned ordinary-payment callback advertises public comments. First-party clients explicitly
send `share_comment=1` after displaying this choice. Older callbacks and other addresses keep their
comments in wallet history. The service receives callback query parameters
over HTTPS. Callback URLs carry payer text. Configure every TLS terminator, reverse proxy and CDN
to omit the query string from stored access and error logs.

| Method | Request | Result |
| --- | --- | --- |
| `POST /lnaddr/messages/session` | NIP-98 over `{owner,spark,challenge}`, optionally `access: "outgoing"` | Read or outgoing-write session scoped to the signer, wallet and challenge, for 8 hours or until restart |
| `POST /lnaddr/messages` | Read bearer and `{refs: string[]}` | `{messages: [{ref,message}]}` for exact requested incoming or outgoing references |
| `POST /lnaddr/messages/outgoing` | Outgoing-write bearer and `{paymentHash,transferId?,message}` | `{ok:true}` after a durable write |
| `POST /lnaddr/messages/host` | Pinned host NIP-98 over `{owner,spark,refs}` | Scoped matches as above, with optional `paymentHash` on a service-confirmed incoming transfer or Spark invoice match |
| `POST /lnaddr/messages/host/outgoing` | Pinned host NIP-98 over `{owner,spark,paymentHash,transferId?,message}` | `{ok:true}` after a durable write on behalf of a paying grant |

The client generates a random 32-byte secret, encodes it as lowercase hex, and sends its
SHA-256 (over that UTF-8 hex string) as `challenge`. The lookup bearer is `<token>.<secret>`.

Each reference is lowercase hex SHA-256 of the UTF-8 string
`nostr.buzz/received/v1/<owner>/<spark>/<kind>/<value>` with lowercase identifiers and kind
`hash`, `invoice` or `transfer` for incoming payments, and `outgoing-hash` or
`outgoing-transfer` for outgoing payments. Lookups take at most 96 digests. A caller with
a 256 KiB response limit can request ten digests per batch to allow for 4,096-byte
messages and JSON escaping.
References alone grant no access. Each record keeps its
issuance-time owner and wallet even if the name is released or reassigned. Store
`DATA_DIR/received.sqlite` together with `lightning.json`. AES-256-GCM protects note and job
contents at rest with a purpose-specific key derived from the service's existing zap secret.
The running service can decrypt them. The browser keeps separate read and write bearers in memory.

Outgoing shared messages accept up to 4,096 UTF-8 bytes of nonblank text, a lowercase
64-hex payment hash and an optional Spark transfer UUID. The browser derives the write
scope from its signed session. Addressless wallets can write. The first message wins.
An exact retry succeeds, and a retry with the same text can attach a missing transfer ID.
A conflicting message or alias returns 409. Only a new note consumes admission capacity.
At either daily limit the write returns HTTP 429 with code `DAILY_NOTE_LIMIT`.
Capacity reopens as individual admissions reach 24 hours of age. Archived messages stay
readable indefinitely, including while new writes are rate-limited.

| Writer at admission | New notes per owner in 24h | New notes across this class in 24h |
| --- | --- | --- |
| Browser without a matching registered address | 128 | 1,024 |
| Browser with a matching registered address | 128 | 4,096 |
| Pinned wallet host | 256 | 8,192 |

The browser signature identifies the Nostr owner. Its shared message annotates an existing
wallet-history row when an exact reference matches. It provides no independent proof of
payment or Spark key ownership. Rotating Spark identities uses the same owner's quota.
Push keeps outgoing messages in a separate encrypted table in `received.sqlite`. The
existing online SQLite backup includes it. Upgrading a restored older database creates
the empty table and preserves incoming history.

For hosted access, set only the public pin in the push Compose `.env`. Both host routes
are disabled when it is empty. The host signs a fresh NIP-98 event for each POST, including
the exact URL, method and SHA-256 of the raw JSON body. The URL uses the configured
`PUBLIC_URL`, or HTTPS with the Compose `VIRTUAL_HOST` (default `push.nostr.buzz`).
The host parent must authorize history access for the requested owner and wallet before a
read, and verify the paying grant and actual outgoing payment before a write. These routes
return no credentials. Changing the pin changes which host may act for registered and
addressless wallets.

Every outgoing match returns exactly `{ref,message}`, including messages written by the
pinned host. A direct outgoing Spark transfer can therefore carry an annotation without
acquiring a Lightning payment hash or settlement proof. Only a host read matching an
incoming transfer or Spark invoice may receive `{ref,message,paymentHash}`. This hash comes
from the original service-issued BOLT11 after confirmed settlement. Older rows whose
original hash is unavailable return the message alone. Browser reads always return
`{ref,message}`.

Spark settlement checks resume after restart. Confirmed messages persist. An exact provider
transfer ID (including a finalized per-invoice Spark fallback when present) can identify a
history row that lacks its payment hash. A ten-minute invoice becomes eligible for removal
after 15 minutes, once Spark confirms it is unpaid or failed and any direct fallback also
has a definite unpaid outcome. Indeterminate jobs survive restarts and backup restores.
After a day the worker checks them hourly until Spark supplies a definite outcome. They
continue to count toward the limit of 64 jobs per Spark wallet and 1024 across the service.
Ordinary invoices without a message or zap do not consume a queue slot.

Payment confirmation and the signed public zap receipt commit together before relay I/O.
The publisher sends the signed event from a separate process with its own DNS and sockets.
New receipts take priority over retries. During the first hour, a receipt without any relay
acknowledgment is scheduled for another attempt within 30 seconds. After an acknowledgment,
remaining destinations use exponential backoff. The service retries each outstanding relay for up to 24 hours, accepting a matching
positive NIP-01 `OK` or an explicit matching `duplicate:` acknowledgment. A restart uses
the same signed event. After the deadline the service logs the failure and retains the
encrypted receipt with its outstanding destinations in the backup. Operators can count these
with `SELECT count(*) FROM zap_outbox WHERE due IS NULL` in the receipt database.

Each website build packages `/names/snapshot`, which the site serves while this server is
down. Registered names and Lightning address changes are live as soon as the backend
applies them.

### Protect the HTTPS callback on nginx-proxy

For the Compose deployment above, inspect the HTTPS `server_name push.nostr.buzz` block with
`docker exec nginx-proxy nginx -T`. In the proxy's persistent `vhost.d` mount, append the
following to `push.nostr.buzz`. This is the HTTPS server-level include. The callback location
sits alongside the wallet-host and other locations. Preserve the vhost's existing directives.
For another deployment, use its hostname, generated upstream and keepalive setting.

```nginx
# /etc/nginx/vhost.d/push.nostr.buzz
location ~ ^/lnurlp/[^/]+/callback$ {
    access_log off;
    error_log /dev/null crit;
    proxy_pass http://push.nostr.buzz;
    set $upstream_keepalive true;
}
```

The URI-less `proxy_pass` forwards the original path and query to the push service.
The location discards its error stream because nginx upstream errors can include the
entire request line. Access-log formatting alone cannot redact those errors. Apply equivalent
redaction at any outer proxy, HTTP redirect or collector that records requests before HTTPS
location selection. [nginx-proxy per-vhost configuration](https://github.com/nginx-proxy/nginx-proxy/blob/main/docs/README.md#per-virtual_host)

When adding the include file for the first time, regenerate the nginx-proxy config using the
deployment's docker-gen workflow. For an existing include, validate and reload with
`docker exec nginx-proxy nginx -t && docker exec nginx-proxy nginx -s reload`.
Confirm with `nginx -T` that the callback location is present on the HTTPS vhost. Request
`/health?probe=<unique-control>` and then `/lnurlp/<linked-name>/callback?amount=0&comment=<unique-marker>`
over HTTPS. A linked name returns HTTP 400 before invoice creation. Verify that the control
appears in the access log and that the callback marker is absent from the access log, error
log and downstream collectors. In staging, repeat with the upstream unavailable to check 502s.

## Limits

- Relays that only serve gift wraps after NIP-42 AUTH (for example `auth.nostr1.com`) cannot be watched,
  because the server has no key to authenticate with. Keep at least one open inbox relay.
- Push endpoints must belong to Google, Mozilla, Apple or Microsoft push services.
- Relay URLs must be public `wss://` hosts.
- Link previews only fetch public `http(s)` hosts on ports 80 and 443. Every connection and redirect is checked
  against private addresses, pages are read up to 512 KB, and each fetch stops after 6 seconds.

## Shared links

Apps that show a preview of a nostr.buzz link get a small page with its title, words and picture
(`share-cards.js`), for posts, articles, profiles and Nostr addresses (`/name@site`). A link without
a picture of its own gets one drawn here (`card-image.js`, with `rsvg-convert` and the Noto fonts).

A site changed and its old preview is still shown? Previews are kept for a while. Forget one with:

```sh
docker compose exec push node forget-preview.js https://example.com/page
```
