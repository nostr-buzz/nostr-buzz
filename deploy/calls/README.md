# nostr.buzz calls

The web client uses `https://push.nostr.buzz` as its broker origin. The existing HTTPS vhost routes grant requests to the independent broker and WebSocket signaling to LiveKit. Media connects directly to the advertised public IP. The client owns media encryption and call invitations.

| Public request | Result |
| --- | --- |
| `GET /.well-known/concord/av` | 204 while the SFU responds to its internal health probe |
| `GET /.well-known/concord/av/<64 lowercase hex room key>` | A five-minute JWT, a fresh 192-bit participant identity, and `wss://push.nostr.buzz` |
| `GET /rtc`, `/rtc/v1`, and their `/validate` paths | LiveKit WebSocket or HTTP validation |

Compatible web clients can send a credentialless cross-origin GET with an Authorization header. Only a verified kind-27235 grant signed by the room key authorizes issuance. The signed URL, method, empty content, 32-byte nonce, and timestamp within 60 seconds are checked. A signed expiration tag further shortens the validity window. SQLite retains a digest of each accepted room and nonce for at least 240 seconds across process restarts. The replay volume also holds the meeting directory and pending room closures. The broker never receives an account key, call secret, or media key.

A participant can subscribe in one room and publish microphone, camera, and screen video tracks. The one-to-one SFU caps rooms at four participants. The broker accepts up to 30 grant attempts per source IP, 16 verified requests per room, and 1,200 total attempts per minute. The proxy overwrites the source-IP header. Keep both service HTTP ports private on the operator-controlled Docker network and preserve the client address at the TLS terminator. The TLS locations suppress request logging because WebSocket query strings can contain access tokens.

## Meeting API

Use `/api/meetings` on the public broker origin. Encode each slug path segment with `encodeURIComponent(slug)`. POSTs take UTF-8 `application/json`, up to 4,096 bytes. Browser clients can use a credentialless cross-origin request with `Content-Type` and `Authorization`. All broker responses use `Cache-Control: no-store`.

| Request | Body and authorization | Success |
| --- | --- | --- |
| `POST /api/meetings` | `{slug,title,password?}`, signed | `201 {slug,title,owner,locked}` |
| `GET /api/meetings/:encodedSlug` | Public | `200 {slug,title,owner,locked}` for an active meeting |
| `POST /api/meetings/:encodedSlug/join` | `{name,password?}`, optionally signed | `200 {url,token,identity}` |
| `POST /api/meetings/:encodedSlug/end` | `{}`, signed by owner | `204` after the media room has closed or its absence is confirmed |

- Slugs consist of groups of Unicode letters or numbers separated by single ASCII hyphens. Leading, repeated and trailing hyphens are invalid. The broker stores and looks up the lowercase NFC form, up to 60 Unicode code points. For example, `Team-جلسه` becomes `team-جلسه`. The stored form is returned on creation.
- Title and name are required, trimmed, and limited to 120 and 80 Unicode code points respectively. Control characters are rejected. Omit `password` for an open meeting. When supplied it must be a nonempty string of up to 256 UTF-8 bytes. Passwords are case-sensitive and retain spaces. Unknown JSON fields return `400`.
- The owner's 64-character lowercase hex pubkey comes from the create signature. The signing owner may join without a password. Other signers have guest permissions. A supplied invalid authorization returns `401` even on a public meeting.
- Serialize the POST body once. Compute lowercase hex SHA-256 over those exact UTF-8 bytes, including whitespace. Sign a kind-27235 event with empty content, an integer Unix timestamp within 60 seconds, and exactly one two-element tag for each of `u` (absolute, **as-sent** percent-encoded public URL), `method` (`POST`), and `payload` (digest). Send `Authorization: Nostr <base64 of UTF-8 signed event JSON>` with the original body bytes. This applies to the literal `{}` as well. Each verified event ID is consumed once, including across restarts. Add a fresh random `nonce` tag to distinct requests with otherwise identical signing material in the same second. [NIP-98 HTTP Auth](https://github.com/nostr-protocol/nips/blob/master/98.md)
- A grant has a five-minute admission lifetime and a fresh random identity. Its participant `metadata` is a JSON string containing `{"host":true}` for the signing owner or `{"host":false}` for a guest. Clients should read this value from LiveKit. Participants can publish microphone, camera, screen video/audio, and data messages. Only the broker can set participant metadata or administer rooms.

Errors use `{"error":"code"}`. Check the HTTP status before decoding a success payload.

| Status | Codes |
| --- | --- |
| 400 | `invalid_slug`, `invalid_title`, `invalid_name`, `invalid_password`, `invalid_json`, `unknown_field`, `invalid_source` |
| 401 | `authorization_required`, `invalid_authorization` |
| 403 | `password_required` (missing or incorrect), `owner_required`, `invalid_preflight` |
| 404 | `not_found` (unknown or ended meeting) |
| 405 / 413 / 415 | `method_not_allowed` / `body_too_large` / `expected_json` |
| 409 | `slug_taken`, `replayed_authorization` |
| 429 | `rate_limited`, `busy`, `meeting_quota` |
| 503 | `service_unavailable` |

Run one broker process per SQLite volume. Creation atomically reserves the normalized slug. The volume stores the owner, title, a random room ID, and an optional salted scrypt verifier (16-byte salt, 32-byte digest, N=32768, r=8, p=3). A join explicitly opens the media room as needed. Ending first removes it from discovery and admission, then disconnects participants. If the media service fails, the broker returns 503 and retries the durable closure on startup and every ten seconds. The slug becomes reusable after deletion succeeds. Each generation gets a fresh internal ID.

Meetings have their own 32-seat LiveKit service, signing key, and public signaling prefix `/meeting-sfu`. Its `room.auto_create: false` setting prevents a still-valid participant grant from recreating a retired generation. The separate key also prevents a meeting grant from working at the one-to-one signaling endpoint. The internal room-management API stays on the Docker network. [LiveKit room management](https://docs.livekit.io/intro/basics/rooms-participants-tracks/rooms/)

Meeting admission has a separate fixed one-minute window. Before reading bodies or verifying signatures, the broker limits meeting requests to 2,400 total, 180 per IP, 90 POSTs per IP and 120 join attempts per slug. Password checks allow 12 guest attempts per IP and slug per minute. At most 64 requests and two scrypt operations run concurrently. SQLite reserves up to 32 meeting slugs per owner and 4,096 across the broker. Ending releases the reservation. A 429 includes `Retry-After`.

## Local meeting integration

Compose sets `MEETING_KEY_FILE` to the mounted meeting key. A standalone broker launched with just the original calls key continues serving one-to-one calls and returns 503 on the meeting API.

Open the stand-alone meeting UI at `http://localhost:8080/meeting`. Vite proxies `/api/meetings` to the broker on `127.0.0.1:8791` and `/meeting-sfu/rtc` signaling to LiveKit on `127.0.0.1:17880`. Sign the browser-visible URL. Keeping both public URLs on the Vite origin works with the local content security policy.

From this directory, generate two disposable keys with Node 24.

```sh
npm ci --ignore-scripts --no-audit --no-fund
export CALL_TEST_DIR="$(mktemp -d)"
node --input-type=module <<'NODE'
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
for (const name of ['livekit', 'meetings']) {
  const key = 'LK' + randomBytes(16).toString('hex') + ': ' + randomBytes(32).toString('hex');
  writeFileSync(process.env.CALL_TEST_DIR + '/' + name + '.keys', key + '\n', { mode: 0o600, flag: 'wx' });
}
NODE
```

For broker and signaling checks, this Docker example starts the production meeting-room configuration on loopback. For a browser media test on macOS, run the native LiveKit server on `127.0.0.1:17880` with the meeting key, loopback ICE candidates and `room.auto_create: false`. The Docker Desktop loopback setup did not establish a media connection in local testing.

```sh
docker run -d --rm --name buzz-meeting-dev \
  -p 127.0.0.1:17880:7880 -p 127.0.0.1:7891:7891/tcp -p 127.0.0.1:7892:7892/udp \
  -v "$CALL_TEST_DIR/meetings.keys:/run/calls/meetings.keys:ro" \
  -v "$PWD/meetings-livekit.yaml:/etc/livekit.yaml:ro" \
  livekit/livekit-server:v1.13.11 --config /etc/livekit.yaml --node-ip 127.0.0.1
```

For the native macOS alternative, start LiveKit v1.13.11 with this configuration. It binds signaling and media to the Mac's loopback interface for testing with multiple browser sessions on that Mac.

```sh
cat > "$CALL_TEST_DIR/mac.yaml" <<EOF
port: 17880
bind_addresses: ["127.0.0.1"]
key_file: "$CALL_TEST_DIR/meetings.keys"
rtc:
  interfaces: { includes: ["lo0"] }
  node_ip: 127.0.0.1
  use_external_ip: false
  enable_loopback_candidate: true
  tcp_port: 17881
  udp_port: 17882
room: { auto_create: false, max_participants: 32 }
EOF
livekit-server --config "$CALL_TEST_DIR/mac.yaml"
```

Start the broker in the shell containing `CALL_TEST_DIR`.

```sh
ALLOW_INSECURE_LOCALHOST=1 PUBLIC_ORIGIN=http://localhost:8080 PORT=8791 \
  MEETING_SFU_URL=ws://localhost:8080/meeting-sfu MEETING_SFU_API_URL=http://127.0.0.1:17880 \
  KEY_FILE="$CALL_TEST_DIR/livekit.keys" MEETING_KEY_FILE="$CALL_TEST_DIR/meetings.keys" \
  REPLAY_DB="$CALL_TEST_DIR/state.sqlite" node broker.ts
```

The local switch requires an HTTP loopback public origin and loopback bind address (`HOST` defaults to `127.0.0.1`). The default production mode requires HTTPS for the broker and WSS for public meeting signaling. `MEETING_SFU_API_URL` addresses the private LiveKit RoomService. `SFU_HEALTH_URL` probes the separate one-to-one SFU if you also run it locally. Stop the foreground broker and SFU when finished (`docker stop buzz-meeting-dev` for the container example).

## Production prerequisites

- Use a Linux host with Docker Compose and the existing external Docker network `proxy`. The checked deployment runs nginx-proxy in container `proxy` with an ACME-issued certificate for `push.nostr.buzz`.
- Set `MEDIA_IP` to the public IPv4 that reaches this SFU. Open or forward TCP 7881 and UDP 7882 for one-to-one calls and TCP 7891 and UDP 7892 for meetings to the same ports on the host in the provider and host firewalls. HTTPS 443 already reaches the proxy. Keep TCP 7880 and 8788 unpublished.
- Set the web build's `VITE_CALL_BROKER_URL` to the HTTPS origin when overriding its default. The project's Pages workflow reads `CALL_BROKER_URL` for that setting.
- Keep the host clock synchronized. Plan a brief call interruption for SFU upgrades.

The existing coturn listener at `push.nostr.buzz:3478` serves UDP and TCP for peer-to-peer calls. Its peer policy excludes the media host's own public IP and private ranges. Consequently it cannot relay to this co-located SFU. TLS is disabled on coturn, and the HTTPS proxy occupies TCP 443. This deployment advertises direct ICE/UDP and ICE/TCP. Providing TURN/TLS on 443 requires a separate reachable relay address or coordinated TCP routing and certificates. A compatible external coturn can be configured through LiveKit's `rtc.turn_servers` with a mounted `secret_file` and short-lived participant credentials. Verify an actual relay-only call before advertising it. [LiveKit server configuration](https://github.com/livekit/livekit/blob/v1.13.11/config-sample.yaml)

## Install after release coordination

The sibling of the production push directory is `/opt/sbc-infra/nostr-services/nostr-buzz-calls`. Copy the tracked deployment inputs from this directory there. Exclude local dependencies, staging files, key files and replay data.

On the host, provision both service keys as root. Existing keys are preserved during upgrades. Each file must be readable by UID 10001 in the broker and its respective SFU container. Rootless or user-namespace-remapped Docker needs the corresponding mapped host UID.

```sh
install -d -m 0700 /etc/nostr-buzz-calls
python3 - <<'PY'
import os, secrets
for name in ("livekit", "meetings"):
    path = f"/etc/nostr-buzz-calls/{name}.keys"
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        continue
    with os.fdopen(fd, "w") as f:
        f.write("LK" + secrets.token_hex(16) + ": " + secrets.token_hex(32) + "\n")
        os.fchown(f.fileno(), 10001, 10001)
PY
```

In the release directory, put the verified public IPv4 in a line `MEDIA_IP=<address>` in the local `.env`. Compose mounts each key read-only. For rotation, provision a replacement file and recreate the broker and the corresponding SFU together. Back up the SQLite volume with a consistent SQLite backup or a stopped broker. It contains the active meeting directory.

```sh
cd /opt/sbc-infra/nostr-services/nostr-buzz-calls
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
```

The live vhost include is `/etc/nginx/vhost.d/push.nostr.buzz` in container `proxy`. Preserve its existing Lightning callback location. Install the calls locations into the same persistent volume and append one include to the existing server block. Run as root on the host.

```sh
set -eu
vhosts=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/etc/nginx/vhost.d"}}{{.Source}}{{end}}{{end}}' proxy)
test -f "$vhosts/push.nostr.buzz"
install -m 0644 push-vhost.conf "$vhosts/nostr-buzz-calls.locations"
line='include /etc/nginx/vhost.d/nostr-buzz-calls.locations;'
grep -Fxq "$line" "$vhosts/push.nostr.buzz" || printf '\n%s\n' "$line" >> "$vhosts/push.nostr.buzz"
docker exec proxy nginx -t
docker exec proxy nginx -s reload
```

## Verify and roll back

```sh
curl --silent --show-error --output /dev/null --write-out '%{http_code}\n' \
  https://push.nostr.buzz/.well-known/concord/av
```

Expect 204 on discovery, 401 for an unsigned request to a correctly shaped room path, and 204 on a GET/Authorization CORS preflight from a different origin. With two new web/PWA sessions on external networks, join the same call, enable the cameras, and confirm received audio, decoded video, and encrypted publications. Check the selected ICE candidate pair and repeat with UDP blocked to exercise TCP. Only synthetic grants or JWTs should be used in local verification and they should stay in memory. [CORD-07](https://concordprotocol.org/spec/cord-07/) · [LiveKit ports](https://docs.livekit.io/transport/self-hosting/ports-firewall/)

To withdraw the service, remove only the calls include line from the existing vhost file, run `docker exec proxy nginx -t` and reload the proxy. Then run `docker compose down` in the calls release directory. Preserve the replay volume and both signing files when retrying. The push backend and its data have a separate Compose project.
