import { getToken } from 'nostr-tools/nip98';

import { PUSH_SERVER } from '@/lib/push/client';

/**
 * The server's clock, for requests it only accepts when signed within the last minute.
 * A computer whose own clock is a few minutes off could otherwise never claim a name or a
 * Lightning address ("Signed too long ago"). The app asks the server for the time and signs
 * with that; when the server can't be asked, it signs with the device's clock as before.
 */
const FRESH = 10 * 60_000;
/** Below this the device's clock is good enough, and its own time is used untouched. */
const TOLERANCE = 5;

let offset = 0;
let syncedAt = 0;
let syncing: Promise<void> | undefined;

/** Learns how far the device's clock is from the server's. Never throws. */
export function syncServerClock(force = false): Promise<void> {
  if (!force && syncedAt && Date.now() - syncedAt < FRESH) return Promise.resolve();
  syncing ??= (async () => {
    try {
      const sent = Date.now();
      const response = await fetch(`${PUSH_SERVER}/time`, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(4000) });
      const body: unknown = response.ok ? await response.json() : null;
      const now = body && typeof body === 'object' && 'now' in body ? body.now : undefined;
      if (typeof now !== 'number' || !Number.isFinite(now)) return;
      // The answer was made about halfway between asking and hearing back.
      const difference = now - (sent + Date.now()) / 2000;
      offset = Math.abs(difference) > TOLERANCE ? difference : 0;
      syncedAt = Date.now();
    } catch {
      // Offline or an older server: keep what is known.
    } finally {
      syncing = undefined;
    }
  })();
  return syncing;
}

/** Now, in seconds, by the server's clock. */
export const serverNow = () => Math.floor(Date.now() / 1000 + offset);

/** A NIP-98 token like nostr-tools' `getToken`, dated by the server's clock. */
export async function signedToken(...[url, method, sign, includeScheme, payload]: Parameters<typeof getToken>): Promise<string> {
  await syncServerClock();
  return getToken(url, method, (template) => sign({ ...template, created_at: serverNow() }), includeScheme, payload);
}
