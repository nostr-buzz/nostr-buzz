# Nostr AI

Nostr AI provides anonymous text and voice conversations on the public Nostr.buzz landing page. A launcher opens a separate-origin widget on demand. Configure and validate the assistant on staging before enabling it on the public site.

## Runtime

| Component | Responsibility |
| --- | --- |
| Landing page | Checks the configured widget's public availability, opens the frame on a user gesture, handles focus, sizing and theme. |
| Widget | Renders Markdown as React elements, streams responses, presents sources and manages microphone permission and playback. The separate origin has its own browser storage boundary. |
| API | Issues anonymous session bearers, enforces budgets, retrieves citations, streams model text, issues microphone-only room grants and maintains the shared text/voice history in memory. |
| Voice worker | Joins only explicitly dispatched LiveKit rooms. Connects the visitor's microphone to the configured speech pipeline or realtime model. Grounds turns through the same API. |
| SQLite | A reference index and a separate aggregate usage database. Use a single API replica per state volume. Documents and aggregate counters survive a restart. Conversations expire with the process or session. |

The assistant has no signer, Nostr relay publishing, wallet or administrative tools. The worker receives microphone audio intended for the assistant. Speech recognition and realtime providers receive that audio if configured. Use provider retention controls consistent with the notice shown to visitors. A text filter can reject recognizable credentials. Spoken content reaches recognition before a transcript can be checked. Never speak or paste secrets into the assistant.

## Install on the existing host

Use a separate checkout of the reviewed release on the server. Run the following commands from `assistant/deploy` in that checkout. The existing release updater continues to own the messenger, other services and static web assets. This optional stack has its own lifecycle and data volume.

1. Point the widget hostname (for example `ai.nostr.buzz`) at the edge. The hostname must differ from the site's origin. Create private `api.env` and, for voice, `worker.env` with permissions 0600. See the [API settings](api/README.md) and [voice worker settings](voice/README.md). Keep the API, worker, provider and LiveKit credentials out of all Vite variables. Set the GitHub Actions repository variable `ASSISTANT_ORIGIN` to the public HTTPS widget origin when ready to include the launcher in a new website build. An unset variable omits the launcher and its configuration request.
2. Build the API and initialize the knowledge index. This fetches public source documents and needs outbound HTTPS to GitHub, its raw content host, nostr.com and nostr.buzz.

   ```sh
   docker compose --profile text build api
   docker compose --profile text run --rm api node ../knowledge/refresh.mjs
   ```

3. Set `ASSISTANT_ENABLED=true` after configuring and validating the text model, dedicated administrator secret, privacy notice and budgets. Keep `ASSISTANT_VOICE_ENABLED=false` until the voice worker and media path pass their checks. Start the API and check its health.

   ```sh
   docker compose --profile text up -d api
   curl --fail http://127.0.0.1:8793/healthz
   ```

4. On the existing Caddy host install `assistant.caddy` at `/opt/nostr-buzz/data/caddy-config/nostr-ai/assistant.caddy`. The release's root Caddyfile imports this optional directory. Use the real landing domain in `frame-ancestors`. The snippet exposes only the widget, assets, signaling and public API routes. The private worker and statistics endpoints stay off the public proxy. Validate before reloading.

   ```sh
   cd /opt/nostr-buzz
   docker compose exec -T edge caddy validate --config /etc/caddy/Caddyfile
   docker compose exec -T edge caddy reload --config /etc/caddy/Caddyfile
   ```

5. Check the public configuration, open the launcher at the landing origin, send a question and open a citation. Validate an interrupted answer, session reset, microphone denial and text fallback. Test across a phone and desktop on separate networks before public voice activation.

## LiveKit deployment

Use a **dedicated LiveKit project or instance** for the assistant. Create new API credentials for the API and worker. Reusing the production calling or meetings credentials would allow the worker to administer unrelated rooms.

For LiveKit Cloud, configure its public `wss://` URL, API key and secret, the matching worker environment, and `ASSISTANT_VOICE_ENABLED=true` on the participating services. Choose compatible STT, LLM and TTS providers or a realtime provider. Start the voice profile with `docker compose --profile voice up -d --build`. The room API and Agents signaling use outgoing HTTPS/WSS. LiveKit Cloud supplies its media and TURN configuration.

For self-hosting, generate dedicated LiveKit credentials. Write `livekit.keys` as a YAML mapping of API key to secret readable inside the SFU by UID 10001, mode 0640. Set `ASSISTANT_MEDIA_IP` in the compose `.env` to the reachable public IPv4 address. The API uses `ASSISTANT_LIVEKIT_URL=wss://ai.nostr.buzz` and `ASSISTANT_LIVEKIT_API_URL=http://sfu:7880`. The worker uses `LIVEKIT_URL=ws://sfu:7880`. The proxy routes browser signaling to the loopback port 7900. The control API and agent registration are available on the private Docker network. Allow client media on UDP 7902 and TCP 7901, and forward those exact ports through NAT.

```sh
docker compose --profile voice --profile self-hosted up -d --build
```

On restrictive networks, provide authenticated TURN/TLS on a dedicated TLS endpoint reachable on TCP 443. Configure the self-hosted SFU to advertise it, install trusted certificates and allow its relay port range through the firewall. Adapt the existing [TURN deployment and relay-only acceptance procedure](../deploy/calls/README.md) for the dedicated SFU. Verify that both participants exchange audio using a selected relay candidate before advertising restrictive-network support. A reachable WebSocket confirms signaling only.

## Refresh reference material

Run `docker compose --profile text run --rm api node ../knowledge/refresh.mjs` whenever source material changes or on a daily operator timer. Select groups with `ASSISTANT_KB_SOURCES=nips,protocol,product,blossom,sites`. Visitors cannot add or fetch URLs. The refresh process accepts only those named groups and fixed source locations. It pins GitHub content to immutable commits and tracks blob versions, source URLs, and the time a new document version was indexed. Website metadata uses a content digest. It imports publisher-controlled metadata from the public sites and excludes their feeds.

The index uses SQLite FTS5 and a small multilingual terminology map. Explicit NIP identifiers take priority and each indexed NIP includes the authoritative directory status and its specification text. A listing or a draft marker alone does not establish widespread implementation. Unchanged document versions are retained. A successful refresh updates the live index in a single transaction. Failed fetches leave the current index available. Back up the two SQLite databases with a consistent SQLite backup or while the API is stopped.

## Monitoring, disabling and rollback

- Check the API on loopback at `/healthz` and the worker via its Compose health check. From the host or private network use `GET /internal/assistant/stats` with the dedicated admin bearer. Monitor active sessions, aggregate token use, estimated cost, voice duration, failures, retrieval errors and latency. Reconciling billed costs requires the provider dashboard and configured rates.
- A missing launcher usually indicates an unset build origin, disabled API, unavailable cross-origin config, or a widget host serving the wrong build. If text succeeds but voice fails, check the worker registration name, credential pairing, public WSS origin, browser permissions, visitor time limit and media reachability.
- For emergency shutdown use `docker compose --profile text exec api touch /state/DISABLED`. This persists across container restarts. Remove that marker after the issue has been resolved. For maintenance set `ASSISTANT_ENABLED=false` in the API environment and recreate the API; changing an env file alone does not update a running container. `docker compose --profile voice --profile self-hosted down` stops this stack. Keep the named state volume when rolling back. Roll back the optional stack checkout and rebuild its images from the previously reviewed version.
- Start with a low concurrent voice limit, especially for local STT or TTS on CPU. Verify provider-side billing caps, HTTPS endpoints, latency, interruption behavior and the retention agreement for each provider before increasing capacity.

## Verification

Run `npm ci --prefix assistant/api`, `npm run test:assistant` and the project's `npm test` from the repository root. Browser integration checks live under `assistant/browser`. The [worker guide](voice/README.md) covers its Python tests and live voice acceptance. All test conversations should use generated content and disposable credentials.
