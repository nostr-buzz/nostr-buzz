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
5. **Only then** remove the five-minute schedule and names-triggered
   publication in a follow-up PR. This first PR does not change either trigger.
   Consider retaining a static snapshot on ordinary code deploys as rollback
   coverage. Remove the redundant push notification to GitHub once the new
   path has been verified and rollback is documented. Do not remove unrelated
   health workflows.

## Rollback

Remove the two rollout route bindings to return these paths to GitHub Pages.
If proxying breaks apex HTTPS or the www redirect, restore the recorded apex
proxy flag and TTL. Keep the origin, other records and DNS delegation intact.
The prior Worker version can also be restored through Workers Deployments.
Before or alongside a rollback, re-enable the old synchronization if it was
removed and refresh the static snapshot. Do not change the apex origin, root
site routes, or invoice callback routing.
