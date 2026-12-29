import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { APP_RELAYS } from '@/lib/social/sources';
import { queryRelays } from '@/lib/social/queryRelays';
import { type AppUpdate, MAX_LIVE_BYTES, parseUpdate, UPDATE_GAP_MS, updateTemplate, WEBXDC_LIVE, WEBXDC_UPDATE } from '@/lib/social/webxdc';

export type NumberedUpdate = AppUpdate & { serial: number; max_serial: number };
const MAX_WAITING = 50;
const LIVE_GAP_MS = 60;

/**
 * What the players of one small app share: its updates, in order, and what is only said live.
 * Nothing leaves this device until `sharing`; what waits goes out then.
 */
export function useWebxdcRoom(room: string | undefined, { sharing, onUpdates, onLive }: { sharing: boolean; onUpdates: (updates: NumberedUpdate[]) => void; onLive: (data: Uint8Array) => void }) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const [ready, setReady] = useState(!room);
  const [joined, setJoined] = useState(false);
  const all = useRef<NumberedUpdate[]>([]);
  const known = useRef(new Set<string>());
  const waiting = useRef<{ update: AppUpdate; signed?: NostrEvent }[]>([]);
  const lastLive = useRef(0);
  // One key per opened app: signing every move with the account would ask, and tell, too much.
  const [liveKey] = useState(generateSecretKey);
  const tell = useRef({ onUpdates, onLive });
  useEffect(() => { tell.current = { onUpdates, onLive }; });

  const add = useCallback((updates: AppUpdate[]) => {
    if (!updates.length) return;
    const start = all.current.length;
    const numbered = updates.map((update, index) => ({ ...update, serial: start + index + 1, max_serial: start + updates.length }));
    all.current.push(...numbered);
    tell.current.onUpdates(numbered);
  }, []);

  useEffect(() => {
    if (!room) return;
    const controller = new AbortController();
    const { signal } = controller;
    const take = (events: readonly NostrEvent[]) => add([...events]
      .filter((event) => !known.current.has(event.id) && verifyEvent(event))
      .sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1))
      .flatMap((event) => { known.current.add(event.id); return parseUpdate(event, room) ?? []; }));
    const filter = { kinds: [WEBXDC_UPDATE], '#i': [room] };
    void (async () => {
      let since = Math.floor(Date.now() / 1000) - 10;
      await queryRelays(nostr, APP_RELAYS, [{ ...filter, limit: 1000 }], signal, { grace: 1000, max: 7000 }).then(take, () => undefined);
      if (signal.aborted) return;
      setReady(true);
      while (!signal.aborted) {
        const started = Math.floor(Date.now() / 1000);
        try {
          for await (const message of nostr.group(APP_RELAYS).req([{ ...filter, since }], { signal })) if (message[0] === 'EVENT') take([message[2]]);
        } catch { /* Closed or offline: tried again below. */ }
        since = started - 30;
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    })();
    return () => controller.abort();
  }, [room, nostr, add]);

  // One update at a time, so a busy app does not flood the relays.
  useEffect(() => {
    if (!room || !sharing || !user) return;
    let stopped = false;
    let timer = 0;
    const send = async () => {
      const next = waiting.current[0];
      if (next) {
        try {
          const event = next.signed ??= await user.signer.signEvent({ ...updateTemplate(room, next.update), created_at: Math.floor(Date.now() / 1000) });
          known.current.add(event.id);
          await nostr.group(APP_RELAYS).event(event, { signal: AbortSignal.timeout(10_000) });
          waiting.current.shift();
        } catch { /* Kept, and tried again. */ }
      }
      if (!stopped) timer = window.setTimeout(send, UPDATE_GAP_MS);
    };
    void send();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [room, sharing, user, nostr]);

  useEffect(() => {
    if (!room || !joined) return;
    const controller = new AbortController();
    const { signal } = controller;
    const me = getPublicKey(liveKey);
    void (async () => {
      while (!signal.aborted) {
        try {
          for await (const message of nostr.group(APP_RELAYS).req([{ kinds: [WEBXDC_LIVE], '#i': [room], since: Math.floor(Date.now() / 1000) - 5 }], { signal })) {
            if (message[0] !== 'EVENT') continue;
            const event = message[2];
            if (event.pubkey === me || event.content.length > MAX_LIVE_BYTES * 1.4 || known.current.has(event.id) || !verifyEvent(event)) continue;
            known.current.add(event.id);
            try { tell.current.onLive(Uint8Array.from(atob(event.content), (char) => char.charCodeAt(0))); } catch { /* Not base64. */ }
          }
        } catch { /* Tried again below. */ }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    })();
    return () => controller.abort();
  }, [room, joined, liveKey, nostr]);

  return {
    /** What was shared before is loaded. */
    ready,
    updates: useCallback(() => all.current, []),
    /** An update of this player: the app gets it back at once, as its API promises. */
    update: useCallback((update: AppUpdate) => {
      add([update]);
      if (waiting.current.length < MAX_WAITING) waiting.current.push({ update });
    }, [add]),
    setJoined,
    live: useCallback((data: Uint8Array) => {
      const now = Date.now();
      if (!room || !sharing || data.length > MAX_LIVE_BYTES || now - lastLive.current < LIVE_GAP_MS) return;
      lastLive.current = now;
      let binary = '';
      for (let at = 0; at < data.length; at += 8192) binary += String.fromCharCode(...data.subarray(at, at + 8192));
      const event = finalizeEvent({ kind: WEBXDC_LIVE, created_at: Math.floor(now / 1000), tags: [['i', room]], content: btoa(binary) }, liveKey);
      void nostr.group(APP_RELAYS).event(event, { signal: AbortSignal.timeout(5000) }).catch(() => undefined);
    }, [room, sharing, liveKey, nostr]),
  };
}
