# Nostr Buzz directory Worker

The static site stays on GitHub Pages. This Cloudflare Worker proxies only
`/.well-known/nostr.json` and `/.well-known/lnurlp/<name>` to the existing push
backend. It answers on nostr.buzz without redirects and does not handle
Lightning invoice callbacks. No account credentials are needed by the Worker.

## Test and roll out

1. Run `node --test edge-directory/directory.test.mjs` from the repository root.
2. In Cloudflare, confirm that the correct nostr.buzz zone is active, the apex
   is already proxied, the existing records and TLS still serve GitHub Pages,
   and neither route conflicts with another Worker or an overriding cache rule.
   If not, stop and treat a DNS onboarding or change as a separate operation;
   do not move nameservers or change TLS as a side effect of this rollout.
3. An authorized operator can use their approved Wrangler installation and
   its signed-in Cloudflare profile, then run
   `wrangler deploy --config edge-directory/wrangler.toml`. The configuration
   does not deploy automatically or create a workers.dev public endpoint.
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

Remove both Worker route bindings to return these paths to GitHub Pages.
Before or alongside a rollback, re-enable the old synchronization if it was
removed and refresh the static snapshot. Do not change the apex origin, root
site routes, or invoice callback routing.
