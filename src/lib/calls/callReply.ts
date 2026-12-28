/**
 * What the called phone did, straight from the push server. The Android app rings and declines with
 * the page closed, and has no key to tell the caller itself (push-server/fcm.js, `callReplies`).
 */
import { bytesToHex } from '@noble/hashes/utils.js';

import { PUSH_SERVER } from '@/lib/push/client';

export type CallReply = 'ringing' | 'busy' | 'declined';

let last: { callId: string; reply: string } | undefined;

/** Random, so the server learns nothing about the call from it. The same for one call. */
export function replyToken(callId: string): string {
  if (last?.callId !== callId) last = { callId, reply: bytesToHex(crypto.getRandomValues(new Uint8Array(32))) };
  return last.reply;
}

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Runs until `signal` aborts or nothing more can follow. */
export async function watchCallReply(callId: string, signal: AbortSignal, onReply: (reply: CallReply) => void): Promise<void> {
  if (!PUSH_SERVER) return;
  let had = '';
  let wait = 250;
  while (!signal.aborted) {
    try {
      const response = await fetch(`${PUSH_SERVER}/call-state`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reply: replyToken(callId), had }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), credentials: 'omit', cache: 'no-store',
      });
      // The invitation may not have reached the server yet.
      if (!response.ok) { await pause(wait); wait = Math.min(wait * 1.5, 4000); continue; }
      const { state } = await response.json() as { state?: unknown };
      if (signal.aborted || state === had) continue;
      if (state !== 'ringing' && state !== 'busy' && state !== 'declined') return;
      had = state;
      onReply(state);
      if (state === 'declined') return;
    } catch {
      await pause(1500);
    }
  }
}
