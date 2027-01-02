# nostr.buzz calls

The web client uses `https://push.nostr.buzz` as its broker origin. The existing HTTPS vhost routes grant requests to the independent broker and WebSocket signaling to LiveKit. Media normally connects directly to the advertised public IP. Meetings can also use the authenticated TURN/TLS fallback described below. The client owns media encryption and call invitations.

| Public request | Result |
| --- | --- |
| `GET /.well-known/concord/av` | 204 while the SFU responds to its internal health probe |
| `GET /.well-known/concord/av/<64 lowercase hex room key>` | A five-minute JWT, a fresh 192-bit participant identity, and `wss://push.nostr.buzz` |
| `GET /rtc`, `/rtc/v1`, and their `/validate` paths | LiveKit WebSocket or HTTP validation |

Compatible web clients can send a credentialless cross-origin GET with an Authorization header. Only a verified kind-27235 grant signed by the room key authorizes issuance. The signed URL, method, empty content, 32-byte nonce, and timestamp within 60 seconds are checked. A signed expiration tag further shortens the validity window. SQLite retains a digest of each accepted room and nonce for at least 240 seconds across process restarts. The replay volume also holds the meeting directory and pending room closures. The broker never receives an account key, call secret, or media key.

A participant can subscribe in one room and publish microphone, camera, and screen video tracks. The one-to-one SFU caps rooms at four participants. The broker accepts up to 30 grant attempts per source IP, 16 verified requests per room, and 1,200 total attempts per minute. The proxy overwrites the source-IP header. Keep both service HTTP ports private on the operator-controlled Docker network and preserve the client address at the TLS terminator. The TLS locations suppress request logging because WebSocket query strings can contain access tokens.

## Meeting API

Use `/api/meetings` on the public broker origin. Encode each slug path segment with `encodeURIComponent(slug)`. POSTs take UTF-8 `application/json`, up to 4,096 bytes. Browser clients can use a credentialless cross-origin request with `Content-Type` and `Authorization`. All broker responses use `Cache-Control: no-store`.

The web app saves new meeting schedules in the host's browser. The invite link carries the title, time, reminder, host public key and admission settings in its URL fragment. Opening the invitation and downloading it to a calendar work without the meeting service. Starting the meeting creates a regular room through the broker. A guest who selects Join can then check the room and enter through the lobby. Hosts choose any required password at startup. The link of a repeating meeting also carries how often it comes back and the host's time zone; the host starts each one from the same link, so the broker sees an ordinary room every time.

| Request | Body and authorization | Success |
| --- | --- | --- |
| `POST /api/meetings` | `{slug,title,password?,waitingRoom?,audio?}`, signed | `201` with public room information |
| `POST /api/meetings` | `{schedule:{startsAt,reminderMinutes,requestId},title,password?,waitingRoom?}`, signed | `201` with the scheduled room and its generated slug, or `200` for a retry |
| `POST /api/meetings/host/scheduled` | `{}`, signed | `200` with the signing host’s scheduled rooms, upcoming first |
| `GET /api/meetings/:encodedSlug` | Public | `200 {slug,title,owner,locked,entryLocked,waitingRoom,audio,schedule?}` for an active meeting |
| `POST /api/meetings/:encodedSlug/join` | `{name,password?,observer?}`, signed for hosts and waiting-room guests | `200 {url,token,identity}` or `202 {waiting:true,ticket}` |
| `POST /api/meetings/:encodedSlug/admission` | `{ticket,cancel?}`, signed by the requesting guest | `202` while waiting, `200` when admitted, `204` on cancellation |
| `POST /api/meetings/:encodedSlug/moderate` | `{action,ticket?,identity?}`, signed | `200 {locked,waiting:[{ticket,name}]}` |
| `POST /api/meetings/:encodedSlug/end` | `{}`, signed by owner | `204` after the media room has closed or its absence is confirmed |

- Slugs consist of groups of Unicode letters or numbers separated by single ASCII hyphens. Leading, repeated and trailing hyphens are invalid. The broker stores and looks up the lowercase NFC form, up to 60 Unicode code points. For example, `Team-جلسه` becomes `team-جلسه`. The stored form is returned on creation.
- Title and name are required, trimmed, and limited to 120 and 80 Unicode code points respectively. Control characters are rejected. Omit `password` for an open meeting. When supplied it must be a nonempty string of up to 256 UTF-8 bytes. Passwords are case-sensitive and retain spaces. Unknown JSON fields return `400`.
- The owner's 64-character lowercase hex pubkey comes from the create signature. The signing owner may join without a password. Other signers have guest permissions. A supplied invalid authorization returns `401` even on a public meeting.
- A schedule requires a future `startsAt` in UTC Unix seconds, `reminderMinutes` of 5, 15, 30, 60, 1440 or null, and a random UUIDv4 `requestId`. Keep the same body and sign it again to recover a successful creation after a lost response. The broker persists the time and reminder on the existing SQLite volume. It generates a random invitation slug matching `s-[0-9a-f]{32}` and reserves that format for scheduled rooms. Anyone with the link can see the title and start time. Admission follows the room’s normal rules and guests may arrive early.
- The calendar download uses the viewer’s chosen reminder. The host’s choice is the default for invitees. Opening the file in a calendar enables that calendar to deliver the reminder.
- Public room information uses `locked` for password protection and `entryLocked` for a host-imposed pause on entry. Existing participants stay connected while entry is paused. Guests can create a temporary signing key for the waiting room. Keep it through polling and cancellation.
- The host can sign `approve` or `deny` with a ticket, `mute` or `remove` with the LiveKit participant identity, and `lock` or `unlock` for the room. An optional ephemeral `observer` public key in the owner's join request can sign `list` during the session. This lets the host see who is waiting without repeatedly prompting their account signer.
- `audio: true` makes an audio room: open (no password, waiting room or schedule), where only the host may publish, and only the microphone. Guests join as listeners who can send data messages (a raised hand). A signed guest join puts the signer's pubkey in the participant metadata, `{"host":false,"speaker":false,"pubkey":"<hex>"}`, so the room can show who is there; an unsigned join listens anonymously. The host (or the host's `observer` session key) signs `speak` or `listen` with a participant identity to grant or take back the microphone. Taking it back also unpublishes the track. The broker updates `speaker` in the metadata to match.
- Pending requests expire after 15 minutes. If the admission response is lost, the guest can retrieve the same grant for 90 seconds by polling with the same ticket and signer. Removal disconnects a participant and clears their recoverable grant. On self-hosted LiveKit, already issued tokens remain valid until expiry. [LiveKit token lifecycle](https://docs.livekit.io/frontends/reference/tokens-grants/#self-hosted-deployments)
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

Run one broker process per SQLite volume. Creation atomically reserves the normalized slug. The volume stores the owner, title, a random room ID, and an optional salted scrypt verifier (16-byte salt, 32-byte digest, N=32768, r=8, p=3). A join explicitly opens the media room as needed. Ending first removes it from discovery and admission, then disconnects participants. If the media service fails, the broker returns 503 and retries the durable closure on startup and every ten seconds. The slug becomes reusable after deletion succeeds. Each generation gets a fresh internal ID. A group call's meeting (`call-` and 24 hex characters) is ended by the broker itself once its media room has been gone for two checks, two minutes apart, because the caller may have left first.

Meetings have their own 32-seat LiveKit service, signing key, and public signaling prefix `/meeting-sfu`. Its `room.auto_create: false` setting prevents a still-valid participant grant from recreating a retired generation. The separate key also prevents a meeting grant from working at the one-to-one signaling endpoint. The internal room-management API stays on the Docker network. [LiveKit room management](https://docs.livekit.io/intro/basics/rooms-participants-tracks/rooms/)

Meeting admission has a separate fixed one-minute window. The broker allows 2,400 requests total, including up to 600 waiting-room polls per IP. Other meeting requests have limits of 180 per IP, 90 POSTs per IP and 120 join attempts per slug. Password checks allow 12 guest attempts per IP and slug per minute. At most 64 requests and two scrypt operations run concurrently. SQLite reserves up to 32 meeting slugs per owner and 4,096 across the broker. Ending releases the reservation. A 429 includes `Retry-After`.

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
  livekit/livekit-server:v1.14.1 --config /etc/livekit.yaml --node-ip 127.0.0.1
```

For the native macOS alternative, start LiveKit v1.14.1 with this configuration. It binds signaling and media to the Mac's loopback interface for testing with multiple browser sessions on that Mac.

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

The app includes Meetings in every web and PWA build. Before publishing a deployment, join a disposable room through the public broker with two clients and verify audio and video in both directions.

- Use a Linux host with Docker Compose and the existing external Docker network `proxy`. The checked deployment runs nginx-proxy in container `proxy` with an ACME-issued certificate for `push.nostr.buzz`.
- Set `MEDIA_IP` to the public IPv4 that reaches this SFU. Open or forward TCP 7881 and UDP 7882 for one-to-one calls and TCP 7891 and UDP 7892 for meetings to the same ports on the host in the provider and host firewalls. HTTPS 443 already reaches the proxy. Keep TCP 7880 and 8788 unpublished.
- Set the web build's `VITE_CALL_BROKER_URL` to the HTTPS origin when overriding its default. The project's Pages workflow reads `CALL_BROKER_URL` for that setting.
- Keep the host clock synchronized. Plan a brief call interruption for SFU upgrades.

The coturn listener at `turn.nostr.buzz` (3478, and TLS on 443) serves peer-to-peer calls, and the web client adds its TLS address on 443 to calls and meetings on this host. Its peer policy excludes private ranges and allows the media host's own public IP, so it can relay to the SFUs' UDP ports. The optional meeting relay runs inside `meeting-sfu` and uses that service's signing key. LiveKit gives each admitted participant expiring TURN credentials over signaling. New allocations have a five-minute credential lifetime and a limit of 24 concurrent allocations per participant identity in a room, counted across rejoins. Established allocations can refresh during longer meetings. [LiveKit TURN authentication](https://github.com/livekit/livekit/blob/v1.13.11/pkg/service/turn.go)

### Meeting TURN/TLS ingress

The base Compose deployment runs direct meeting media. Add `compose.meeting-turn.yaml` once these prerequisites are in place.

1. Assign a TURN hostname and a reachable public IPv4 endpoint on **TCP 443**. This LiveKit release advertises `turns:<hostname>:443?transport=tcp` even when the listener uses another port. Use a dedicated public address with TCP forwarding, or an existing layer-4 router that can route the TURN hostname by TLS SNI. The current wildcard HTTPS listener may already own every local address on port 443. A separate frontend forwarding to host TCP 5349 avoids a port collision. DNS should advertise only addresses that serve the relay. [LiveKit ICE server advertisement](https://github.com/livekit/livekit/blob/v1.13.11/pkg/service/roommanager.go#L994-L1026)
2. Forward raw TCP from that frontend to the chosen host bind address and port. Use TLS passthrough with no HTTP handling or PROXY header. The container terminates TLS on TCP 5349. Permit the frontend to reach the backend in both host and provider firewalls. Size the path for sustained meeting bandwidth and long-lived TCP sessions. On restricted client networks, allow the TURN hostname on TCP 443 as well as the meeting's HTTPS/WSS signaling origin. [LiveKit deployment guide](https://docs.livekit.io/transport/self-hosting/deployment/)
3. Install a publicly trusted certificate chain for the TURN hostname as `fullchain.pem` and its matching key as `privkey.pem` in a dedicated directory. Place actual PEM files there so certificate-manager symlinks resolve inside the container mount. Give container UID 10001 directory traversal and file read access. One installation uses root-owned files, group 10001, directory mode 0750 and key mode 0640. On renewal, replace both files and coordinate a restart of the meeting SFU to load them.
4. Check the **server-side UDP path**. The relay allocates UDP sockets in the container on ports 30000–30999 and sends to the SFU's advertised `MEDIA_IP:7892`. With Docker bridge networking, routing and NAT must support this round trip from the container back to its published media port, including return traffic. This requires hairpin NAT when `MEDIA_IP` is a NAT address. The range is for relay allocations. Clients on the restricted network use TCP 443. Keep the allocation range private to the media path and verify it from outside with relay-only ICE. For an SFU-only egress policy, permit the allocation sockets to reach the meeting SFU's UDP media port and drop their traffic to other destinations.

Set the following values in the release directory's local `.env`. `MEETING_TURN_BIND_IP` must be assigned on the Docker host. The public frontend address can be different.

| Variable | Value |
| --- | --- |
| `MEETING_TURN_DOMAIN` | DNS name on the certificate, without a scheme or port |
| `MEETING_TURN_BIND_IP` | Specific host IPv4 reachable from the TCP frontend |
| `MEETING_TURN_HOST_PORT` | Backend TCP port, default 5349. Use 443 only on a separately available address and socket |
| `MEETING_TURN_CERT_DIR` | Dedicated PEM directory, default `/etc/nostr-buzz-calls/meeting-turn` |

With the base services already running, drain active meetings before recreating their SFU. From the deployment directory, the following commands validate the merged inputs and apply only the meeting service.

```sh
docker compose -f compose.yaml -f compose.meeting-turn.yaml config --quiet
docker compose -f compose.yaml -f compose.meeting-turn.yaml up -d --no-deps meeting-sfu
```

Include both Compose files on subsequent deployments while the fallback is enabled. To return to direct-only meetings, drain active meetings and run `docker compose -f compose.yaml up -d --no-deps --force-recreate meeting-sfu`.

### Verify the restricted network path

From two independent endpoint sessions, join a disposable meeting with fresh broker grants. For acceptance testing, pass `{ rtcConfig: { iceTransportPolicy: 'relay' } }` as the third argument to the LiveKit SDK's `room.connect`. Let the SDK obtain ICE servers and credentials from the SFU. Publish microphone and camera at both ends. In each browser's WebRTC stats, follow the transport's `selectedCandidatePairId` to its `localCandidateId`. Verify `candidateType=relay`, `relayProtocol=tls` and a `turns:` URL for the deployed hostname on port 443. Check every active publishing and subscribing connection. Over a second sample, confirm increasing inbound audio samples and decoded video frames at **both** endpoints. A successful certificate handshake or a gathered relay candidate alone does not verify the media path.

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
