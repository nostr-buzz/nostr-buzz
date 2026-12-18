# Nostr AI

Nostr AI provides anonymous text conversations on the public Nostr.buzz landing page. A launcher opens a separate-origin widget on demand. Configure and validate the assistant on staging before enabling it on the public site.

## Runtime

| Component | Responsibility |
| --- | --- |
| Landing page | Checks the configured widget's public availability, opens the frame on a user gesture, handles focus, sizing and theme. |
| Widget | Renders Markdown as React elements, streams responses and presents sources. The separate origin has its own browser storage boundary. |
| API | Issues anonymous session bearers, enforces budgets, retrieves citations, streams model text and keeps the conversation history in memory. |
| SQLite | A reference index and a separate aggregate usage database. Use a single API replica per state volume. Documents and aggregate counters survive a restart. Conversations expire with the process or session. |

The assistant has no signer, Nostr relay publishing, wallet or administrative tools. Use provider retention controls consistent with the notice shown to visitors. A text filter rejects recognizable credentials before they reach the provider. Never paste secrets into the assistant.

## Install on the existing host

Use a separate checkout of the reviewed release on the server. Run the following commands from `assistant/deploy` in that checkout. The existing release updater continues to own the messenger, other services and static web assets. This optional stack has its own lifecycle and data volume.

1. Point the widget hostname (for example `ai.nostr.buzz`) at the edge. The hostname must differ from the site's origin. Create a private `api.env` with permissions 0600. See the [API settings](api/README.md). Keep the API and provider credentials out of all Vite variables. Set the GitHub Actions repository variable `ASSISTANT_ORIGIN` to the public HTTPS widget origin when ready to include the launcher in a new website build. An unset variable omits the launcher and its configuration request.
2. Build the API and initialize the knowledge index. This fetches public source documents and needs outbound HTTPS to GitHub, its raw content host, nostr.com and nostr.buzz.

   ```sh
   docker compose --profile text build api
   docker compose --profile text run --rm api node ../knowledge/refresh.mjs
   ```

3. Set `ASSISTANT_ENABLED=true` after configuring and validating the text model, dedicated administrator secret, privacy notice and budgets. Start the API and check its health.

   ```sh
   docker compose --profile text up -d api
   curl --fail http://127.0.0.1:8793/healthz
   ```

4. On the existing Caddy host install `assistant.caddy` at `/opt/nostr-buzz/data/caddy-config/nostr-ai/assistant.caddy`. The release's root Caddyfile imports this optional directory. Use the real landing domain in `frame-ancestors`. The snippet exposes only the widget, assets and public API routes. The private statistics endpoint stays off the public proxy. Validate before reloading.

   ```sh
   cd /opt/nostr-buzz
   docker compose exec -T edge caddy validate --config /etc/caddy/Caddyfile
   docker compose exec -T edge caddy reload --config /etc/caddy/Caddyfile
   ```

5. Check the public configuration, open the launcher at the landing origin, send a question and open a citation. Validate an interrupted answer and a session reset. Test on a phone and a desktop.

## Refresh reference material

Run `docker compose --profile text run --rm api node ../knowledge/refresh.mjs` whenever source material changes or on a daily operator timer. Select groups with `ASSISTANT_KB_SOURCES=nips,protocol,product,blossom,sites`. Visitors cannot add or fetch URLs. The refresh process accepts only those named groups and fixed source locations. It pins GitHub content to immutable commits and tracks blob versions, source URLs, and the time a new document version was indexed. Website metadata uses a content digest. It imports publisher-controlled metadata from the public sites and excludes their feeds.

The index uses SQLite FTS5 and a small multilingual terminology map. Explicit NIP identifiers take priority and each indexed NIP includes the authoritative directory status and its specification text. A listing or a draft marker alone does not establish widespread implementation. Unchanged document versions are retained. A successful refresh updates the live index in a single transaction. Failed fetches leave the current index available. Back up the two SQLite databases with a consistent SQLite backup or while the API is stopped.

## Monitoring, disabling and rollback

- Check the API on loopback at `/healthz`. From the host or private network use `GET /internal/assistant/stats` with the dedicated admin bearer. Monitor active sessions, aggregate token use, estimated cost, failures, retrieval errors and latency. Reconciling billed costs requires the provider dashboard and configured rates.
- A missing launcher usually indicates an unset build origin, disabled API, unavailable cross-origin config, or a widget host serving the wrong build.
- For emergency shutdown use `docker compose --profile text exec api touch /state/DISABLED`. This persists across container restarts. Remove that marker after the issue has been resolved. For maintenance set `ASSISTANT_ENABLED=false` in the API environment and recreate the API; changing an env file alone does not update a running container. `docker compose --profile text down` stops this stack. Keep the named state volume when rolling back. Roll back the optional stack checkout and rebuild its images from the previously reviewed version.
- Verify provider-side billing caps, HTTPS endpoints, latency, interruption behavior and the retention agreement for each provider before increasing capacity.

## Verification

Run `npm ci --prefix assistant/api`, `npm run test:assistant` and the project's `npm test` from the repository root. Browser integration checks live under `assistant/browser`. All test conversations should use generated content and disposable credentials.
