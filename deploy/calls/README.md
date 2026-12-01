# nostr.buzz calls

The web client uses `https://push.nostr.buzz` as its broker origin. The existing HTTPS vhost routes grant requests to the independent broker and WebSocket signaling to LiveKit. Media connects directly to the advertised public IP. The client owns media encryption and call invitations.

| Public request | Result |
| --- | --- |
| `GET /.well-known/concord/av` | 204 while the SFU responds to its internal health probe |
| `GET /.well-known/concord/av/<64 lowercase hex room key>` | A five-minute JWT, a fresh 192-bit participant identity, and `wss://push.nostr.buzz` |
| `GET /rtc`, `/rtc/v1`, and their `/validate` paths | LiveKit WebSocket or HTTP validation |

Compatible web clients can send a credentialless cross-origin GET with an Authorization header. Only a verified kind-27235 grant signed by the room key authorizes issuance. The signed URL, method, empty content, 32-byte nonce, and timestamp within 60 seconds are checked. A signed expiration tag further shortens the validity window. SQLite retains a digest of each accepted room and nonce for at least 240 seconds across process restarts. The replay volume holds transient digests. The broker never receives an account key, call secret, or media key.

A participant can subscribe in one room and publish microphone, camera, and screen video tracks. The SFU caps rooms at four participants. The broker accepts up to 30 grant attempts per source IP, 16 verified requests per room, and 1,200 total attempts per minute. The proxy overwrites the source-IP header. Keep both service HTTP ports private on the operator-controlled Docker network and preserve the client address at the TLS terminator. The TLS locations suppress request logging because WebSocket query strings can contain access tokens.

## Production prerequisites

- Use a Linux host with Docker Compose and the existing external Docker network `proxy`. The checked deployment runs nginx-proxy in container `proxy` with an ACME-issued certificate for `push.nostr.buzz`.
- Set `MEDIA_IP` to the public IPv4 that reaches this SFU. Open or forward TCP 7881 and UDP 7882 to the same ports on the host in the provider and host firewalls. HTTPS 443 already reaches the proxy. Keep TCP 7880 and 8788 unpublished.
- Set the web build's `VITE_CALL_BROKER_URL` to the HTTPS origin when overriding its default. The project's Pages workflow reads `CALL_BROKER_URL` for that setting.
- Keep the host clock synchronized. Plan a brief call interruption for SFU upgrades.

The existing coturn listener at `push.nostr.buzz:3478` serves UDP and TCP for peer-to-peer calls. Its peer policy excludes the media host's own public IP and private ranges. Consequently it cannot relay to this co-located SFU. TLS is disabled on coturn, and the HTTPS proxy occupies TCP 443. This deployment advertises direct ICE/UDP and ICE/TCP. Providing TURN/TLS on 443 requires a separate reachable relay address or coordinated TCP routing and certificates. A compatible external coturn can be configured through LiveKit's `rtc.turn_servers` with a mounted `secret_file` and short-lived participant credentials. Verify an actual relay-only call before advertising it. [LiveKit server configuration](https://github.com/livekit/livekit/blob/v1.13.11/config-sample.yaml)

## Install after release coordination

The sibling of the production push directory is `/opt/sbc-infra/nostr-services/nostr-buzz-calls`. Copy the tracked deployment inputs from this directory there. Exclude local dependencies, staging files, key files and replay data.

On the host, create a fresh signing key as root. The exclusive create preserves the existing key on subsequent installs. The file must remain readable by UID 10001 in both containers. Rootless or user-namespace-remapped Docker needs the corresponding mapped host UID.

```sh
install -d -m 0700 /etc/nostr-buzz-calls
python3 - <<'PY'
import os, secrets
path = "/etc/nostr-buzz-calls/livekit.keys"
fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w") as f:
    f.write("LK" + secrets.token_hex(16) + ": " + secrets.token_hex(32) + "\n")
    os.fchown(f.fileno(), 10001, 10001)
PY
```

In the release directory, put the verified public IPv4 in a line `MEDIA_IP=<address>` in the local `.env`. Compose mounts the key file into both services read-only. For rotation, provision a replacement file and recreate both containers together.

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

To withdraw the service, remove only the calls include line from the existing vhost file, run `docker exec proxy nginx -t` and reload the proxy. Then run `docker compose down` in the calls release directory. Preserve the replay volume and signing file when retrying. The push backend and its data have a separate Compose project.
