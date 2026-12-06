import assert from "node:assert/strict";
import test from "node:test";
import { handleRequest } from "./directory.mjs";

const base = "https://nostr.buzz";
const pubkey = "a".repeat(64);
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

test("NIP-05 is answered on-domain; only the lookup name is forwarded", async () => {
  const reply = await handleRequest(new Request(base + "/.well-known/nostr.json?name=alice&other=ignored", {
    headers: { cookie: "session=never-forward", authorization: "Bearer never-forward" },
  }), async (target, init) => {
    assert.equal(target, "https://push.nostr.buzz/.well-known/nostr.json?name=alice");
    assert.deepEqual(init.headers, { accept: "application/json" });
    assert.equal(init.redirect, "manual");
    assert.equal(init.cache, "no-store");
    return json({ names: { alice: pubkey } });
  });
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get("location"), null);
  assert.equal(reply.headers.get("access-control-allow-origin"), "*");
  assert.equal(reply.headers.get("cache-control"), "no-store");
  assert.deepEqual(await reply.json(), { names: { alice: pubkey } });
});

test("Lightning descriptor keeps the existing callback and unknown names stay 404", async () => {
  const descriptor = { tag: "payRequest", callback: "https://push.nostr.buzz/lnurlp/alice/callback",
    minSendable: 1000, maxSendable: 100000, metadata: "[]" };
  const response = await handleRequest(new Request(base + "/.well-known/lnurlp/alice?unused=yes"), async (url) => {
    assert.equal(url, "https://push.nostr.buzz/.well-known/lnurlp/alice");
    return json(descriptor);
  });
  assert.deepEqual(await response.json(), descriptor);
  const missing = await handleRequest(new Request(base + "/.well-known/lnurlp/missing"), () => json({ status: "ERROR" }, 404));
  assert.equal(missing.status, 404);
});

test("Lightning wallets can percent-encode valid address characters", async () => {
  const result = await handleRequest(new Request(base + "/.well-known/lnurlp/nostr%2Ebuzz"), (target) => {
    assert.equal(target, "https://push.nostr.buzz/.well-known/lnurlp/nostr.buzz");
    return json({ tag: "payRequest" });
  });
  assert.deepEqual(await result.json(), { tag: "payRequest" });
});

test("other domains, browser pages, callbacks and unsupported methods are not proxied", async () => {
  const cases = [
    ["https://elsewhere.test/.well-known/nostr.json", "GET", 404],
    [base + "/.well-known/nostr.json.bak", "GET", 404],
    [base + "/.well-known/lnurlp/a/b", "GET", 404],
    [base + "/.well-known/lnurlp/a%2Fb", "GET", 404],
    [base + "/.well-known/lnurlp/nostr%252Ebuzz", "GET", 404],
    [base + "/.well-known/lnurlp/nostr%", "GET", 404],
    [base + "/lnurlp/alice/callback", "GET", 404],
    [base + "/.well-known/nostr.json?name=a&name=b", "GET", 400],
    [base + "/.well-known/nostr.json", "POST", 405],
    [base + "/.well-known/nostr.json", "OPTIONS", 204],
  ];
  for (const [url, method, code] of cases) {
    const result = await handleRequest(new Request(url, { method }), () => assert.fail("unexpected upstream fetch"));
    assert.equal(result.status, code);
  }
});

test("upstream redirects and non-JSON responses are never presented as directory results", async () => {
  const request = new Request(base + "/.well-known/nostr.json");
  for (const origin of [
    () => Response.redirect("https://elsewhere.test/"),
    () => new Response("<h1>Unavailable</h1>"),
    () => { throw new Error("upstream unavailable"); },
  ]) {
    const response = await handleRequest(request, origin);
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("location"), null);
  }
});

test("HEAD probes validate the same origin resource without exposing a body", async () => {
  const response = await handleRequest(new Request(base + "/.well-known/nostr.json", { method: "HEAD" }), (_url, init) => {
    assert.equal(init.method, "GET");
    return json({ names: {} });
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "");
});
