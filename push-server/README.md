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
| `MAX_SUBSCRIPTIONS` | `50000` | Upper bound on registered devices |
| `TURN_URLS` / `TURN_SECRET` | none | Optional TURN relay for calls (coturn `use-auth-secret`), e.g. `turn:turn.example.com:3478` |

Keep `DATA_DIR/vapid.json`. If the VAPID keys change, every device has to subscribe again.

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

## Limits

- Relays that only serve gift wraps after NIP-42 AUTH (for example `auth.nostr1.com`) cannot be watched,
  because the server has no key to authenticate with. Keep at least one open inbox relay.
- Push endpoints must belong to Google, Mozilla, Apple or Microsoft push services.
- Relay URLs must be public `wss://` hosts.
- Link previews only fetch public `http(s)` hosts on ports 80 and 443. Every connection and redirect is checked
  against private addresses, pages are read up to 512 KB, and each fetch stops after 6 seconds.
