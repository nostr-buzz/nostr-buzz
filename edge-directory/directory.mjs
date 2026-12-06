const HOST = "nostr.buzz";
const UPSTREAM = "https://push.nostr.buzz";
const NIP05 = "/.well-known/nostr.json";
const LNURLP = "/.well-known/lnurlp/";
const LIGHTNING_NAME = /^[a-z0-9][a-z0-9._-]{0,29}$/i;

function directoryPath(pathname) {
  if (pathname === NIP05) return NIP05;
  if (!pathname.startsWith(LNURLP)) return null;
  try {
    const name = decodeURIComponent(pathname.slice(LNURLP.length));
    return LIGHTNING_NAME.test(name) ? LNURLP + name : null;
  } catch {
    return null;
  }
}

function responseHeaders() {
  return new Headers({
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, HEAD, OPTIONS",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-nostr-directory": "worker-v1",
  });
}

function failure(status, reason, method, extra = {}) {
  const headers = responseHeaders();
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return new Response(method === "HEAD" ? null : JSON.stringify({ status: "ERROR", reason }), { status, headers });
}

export async function handleRequest(request, fetchOrigin = fetch) {
  const incoming = new URL(request.url);
  const path = directoryPath(incoming.pathname);
  if (incoming.protocol !== "https:" || incoming.hostname !== HOST || !path) {
    return failure(404, "Not found.", request.method);
  }
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: responseHeaders() });
  if (request.method !== "GET" && request.method !== "HEAD") {
    return failure(405, "Method not allowed.", request.method, { allow: "GET, HEAD, OPTIONS" });
  }

  const target = new URL(path, UPSTREAM);
  if (path === NIP05 && incoming.searchParams.has("name")) {
    const names = incoming.searchParams.getAll("name");
    if (names.length !== 1 || names[0].length > 128) return failure(400, "Use one valid name parameter.", request.method);
    target.searchParams.set("name", names[0]);
  }

  try {
    // Call only the two public GET endpoints on the configured origin. Do not
    // forward credentials, arbitrary search parameters or follow redirects.
    const result = await fetchOrigin(target.href, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
    const type = (result.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
    if (![200, 400, 404, 429].includes(result.status) || type !== "application/json") {
      return failure(502, "Directory temporarily unavailable.", request.method);
    }
    const headers = responseHeaders();
    const retryAfter = result.status === 429 ? result.headers.get("retry-after") : null;
    if (retryAfter && /^\d{1,6}$/.test(retryAfter)) headers.set("retry-after", retryAfter);
    if (request.method === "HEAD") await result.body?.cancel();
    return new Response(request.method === "HEAD" ? null : result.body, { status: result.status, headers });
  } catch {
    return failure(502, "Directory temporarily unavailable.", request.method);
  }
}

export default { fetch: (request) => handleRequest(request) };
