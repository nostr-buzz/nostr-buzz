# Nostr Buzz directory Worker

The static site stays on GitHub Pages. This Cloudflare Worker proxies only
`/.well-known/nostr.json` and `/.well-known/lnurlp/<name>` to the existing push
backend. It answers on nostr.buzz without redirects and does not handle
Lightning invoice callbacks. No account credentials are needed by the Worker.

## Test and roll out

1. Run `node --test edge-directory/directory.test.mjs` from the repository root.
2. Use Wrangler 4.171.0 with the signed-in account that owns the zone. Record
   the running version, routes, workers.dev settings and apex DNS record.
   For the initial cutover, verify the Worker has no production routes, then run
   `wrangler deploy --dry-run --config edge-directory/wrangler.staging.toml`
   and `wrangler deploy --config edge-directory/wrangler.staging.toml`.
   Verify the new version is at 100%, workers.dev and preview URLs are disabled,
   and the production route table is still empty for this service.
3. Before proxying the apex, verify the zone is active, its edge certificate
   covers the hostname, and the GitHub Pages origin presents a valid certificate
   for it. Check TLS mode, Worker routes, cache and redirect rules, and the
   existing www redirect. Proxy only the apex record and recheck apex and www
   over HTTPS. Then bind the two patterns listed in `wrangler.toml` to this
   Worker. The staging config is for the initial route-free deployment.
4. Verify real, existing public aliases without making a payment: compare the
   expected public-key mapping and the complete Lightning descriptor with the
   existing backend. The public URLs must return JSON directly (no 3xx), and
   `x-nostr-directory: worker-v1` shows that the Worker answered. The descriptor
   must still point to the expected push host and existing callback path. Check
   a missing name and confirm normal site pages and `/version.json` still work.
5. Once both public lookups pass, Pages can use its normal push-to-main and
   manual triggers. On each build, it still packages the current directory
   from the push server, falling back to the last published snapshot if needed.
   If both are unavailable, the previous Pages deployment stays in place.
   The separate push-health workflow continues to check the backend.

## Rollback

Remove the two rollout route bindings to return these paths to GitHub Pages.
If proxying breaks apex HTTPS or the www redirect, restore the recorded apex
proxy flag and TTL. Keep the origin, other records and DNS delegation intact.
The prior Worker version can also be restored through Workers Deployments.
For a planned rollback, run the Pages workflow manually. Compare its published
`/.well-known/names.json` with `https://push.nostr.buzz/names/snapshot` and
verify a known address directly at the Pages origin before detaching the
routes. In an outage, detach the affected route pair first and refresh the
snapshot as soon as the origin is available.

For a sustained return to Pages, restore the five-minute check and names
trigger from the [pre-cutover workflow](https://github.com/nostr-buzz/nostr-buzz-web/blob/5e5e3df97a8f9c1fedf3d2a6c14777ad9d520808/.github/workflows/deploy-pages.yml)
in a reviewed change. Trigger a manual deployment and confirm that a scheduled
run succeeds. The five-minute check works independently of GitHub credentials
on the push server.
