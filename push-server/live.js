import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/** How long one broadcast may run. */
export const MAX_LIVE_SECONDS = 3 * 3600;
const PATH = /^[0-9a-f]{16}-[0-9a-f]{16}$/;

/**
 * Live video from the app. A signed request gets an address to send to (WHIP) and one to watch
 * (HLS), both on MediaMTX, which asks `allows` before it takes a stream. The pass is an HMAC over
 * the address and its end time, so nothing has to be stored.
 */
export function openLive({ secret, origin, api, maxStreams = 6, request = fetch, now = Date.now }) {
  const key = Buffer.from(hkdfSync('sha256', secret, '', 'nostr.buzz/live/v1', 32));
  const sign = (path, until) => createHmac('sha256', key).update(`${path}:${until}`).digest('hex');
  const ask = async (route, method = 'GET') => {
    const response = await request(api + route, { method, signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error(`MediaMTX answered ${response.status}`);
    return method === 'GET' ? response.json() : undefined;
  };
  const running = async () => ((await ask('/v3/paths/list?itemsPerPage=100')).items ?? []).filter(item => item.source?.id);
  const stop = (item) => ask(`/v3/webrtcsessions/kick/${encodeURIComponent(item.source.id)}`, 'POST').catch(() => {});

  return {
    /** Throws when the media server can't be reached; undefined when it is full. */
    async start(pubkey) {
      const mine = pubkey.slice(0, 16) + '-';
      const streams = await running();
      // One broadcast per person: a new one takes the place of one left behind.
      await Promise.all(streams.filter(item => item.name.startsWith(mine)).map(stop));
      if (streams.filter(item => !item.name.startsWith(mine)).length >= maxStreams) return undefined;
      const path = mine + randomBytes(8).toString('hex');
      const until = Math.floor(now() / 1000) + MAX_LIVE_SECONDS;
      return {
        publish: `${origin}/live/whip/${path}/whip`,
        watch: `${origin}/live/hls/${path}/index.m3u8`,
        token: `${until}.${sign(path, until)}`,
        until,
      };
    },
    /** MediaMTX's question before a stream starts. Watching is open and never asked about. */
    allows({ action, path, protocol, token } = {}) {
      if (action !== 'publish' || protocol !== 'webrtc' || !PATH.test(path ?? '') || typeof token !== 'string') return false;
      const [until, given = ''] = token.split('.');
      if (!/^\d{10}$/.test(until) || Number(until) * 1000 <= now() || !/^[0-9a-f]{64}$/.test(given)) return false;
      return timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(sign(path, until), 'hex'));
    },
    /** Ends broadcasts over the time limit. */
    async sweep() {
      const oldest = now() - MAX_LIVE_SECONDS * 1000;
      for (const item of await running()) if (Date.parse(item.readyTime ?? '') < oldest) await stop(item);
    },
  };
}
