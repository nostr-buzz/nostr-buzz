/**
 * How each call ended, for the call rows in chats and the Calls tab. Kept on this device only,
 * in the store the service worker shares, so a call missed with the app closed counts too.
 */
export interface CallResult {
  /**
   * `silenced`: a stranger called while unknown callers don't ring.
   * `merged`: both called each other at once, and the other call carried on. It has no row.
   */
  end: 'answered' | 'merged' | 'missed' | 'silenced' | 'declined' | 'busy' | 'unanswered';
  /** How long they talked. Absent while the call goes on. */
  seconds?: number;
}

export type CallResults = Record<string, CallResult>;

/** The oldest results go first; their rows then only say which way the call went. */
export const MAX_CALL_RESULTS = 300;

const OPEN_ENDED: readonly CallResult['end'][] = ['missed', 'silenced', 'unanswered'];

/** `results` with one more. News can come late or twice: what the user did is never undone by "missed". */
export function withCallResult(results: CallResults, callId: string, next: CallResult): CallResults {
  const had = results[callId];
  if (had && !(next.end === 'answered' ? had.seconds === undefined : OPEN_ENDED.includes(had.end) && !OPEN_ENDED.includes(next.end))) return results;
  const rest = Object.entries(results).filter(([id]) => id !== callId);
  return Object.fromEntries([...rest, [callId, next] as const].slice(-MAX_CALL_RESULTS));
}
