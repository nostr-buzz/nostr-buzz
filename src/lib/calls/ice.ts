import { PUSH_SERVER } from '@/lib/push/client';

/** Public STUN servers: enough when at least one side has an ordinary home or office network. */
const STUN_SERVERS: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];

let cache: { servers: RTCIceServer[]; at: number } | undefined;
let pending: Promise<RTCIceServer[]> | undefined;

/** STUN plus, when the push server offers it, our TURN relay with credentials for a day. */
export function iceServers(): Promise<RTCIceServer[]> {
  if (cache && Date.now() - cache.at < 10 * 60 * 1000) return Promise.resolve(cache.servers);
  pending ??= (async () => {
    let servers = STUN_SERVERS;
    if (PUSH_SERVER) {
      try {
        const response = await fetch(`${PUSH_SERVER}/ice`, { signal: AbortSignal.timeout(2500), credentials: 'omit', cache: 'no-store' });
        const data = (await response.json()) as { iceServers?: RTCIceServer[] };
        if (response.ok && Array.isArray(data.iceServers) && data.iceServers.length > 0) servers = data.iceServers;
      } catch {
        // No relay available: STUN only.
      }
    }
    cache = { servers, at: Date.now() };
    return servers;
  })().finally(() => { pending = undefined; });
  return pending;
}

function sameHost(a: string, b: string): boolean {
  try { return new URL(a).hostname === new URL(b).hostname; } catch { return false; }
}

/**
 * Our TURN relay over TLS on port 443, for a call or meeting on our own media server. It is the
 * way in on networks that only let web traffic through, where the server's own ports are closed.
 * Plain TURN is left out: anything it could reach, the server's own UDP and TCP ports reach too.
 * A media server someone else runs keeps the relays it hands out itself.
 */
export async function mediaRelay(serverUrl: string): Promise<RTCIceServer[] | undefined> {
  if (!PUSH_SERVER || !sameHost(serverUrl, PUSH_SERVER)) return undefined;
  const relays = (await iceServers()).flatMap((server) => {
    const urls = (Array.isArray(server.urls) ? server.urls : [server.urls]).filter((url) => url.startsWith('turns:'));
    return urls.length && server.username && server.credential ? [{ urls, username: server.username, credential: server.credential }] : [];
  });
  return relays.length ? relays : undefined;
}
