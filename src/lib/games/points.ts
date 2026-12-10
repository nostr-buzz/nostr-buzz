import { PUSH_SERVER } from '@/lib/push/client';

const HEX64 = /^[0-9a-f]{64}$/;

export interface GameAward {
  pubkey: string;
  reason: 'win' | 'zap';
  points: number;
}

export interface GameAwards {
  finished: boolean;
  winners: string[];
  /** What this game earned, as the nostr.buzz server recorded it. */
  awards: GameAward[];
  /** Each player's totals across all games. */
  totals: Record<string, { points: number; wins: number }>;
}

const count = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);

/** Ask the nostr.buzz server to check a game and award its points (safe to repeat). */
export async function fetchGameAwards(gameId: string, signal: AbortSignal): Promise<GameAwards> {
  if (!PUSH_SERVER) throw new Error('No points server');
  const response = await fetch(`${PUSH_SERVER}/games/award`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ game: gameId }),
    signal,
  });
  if (!response.ok) throw new Error(`Points server: ${response.status}`);
  const data: unknown = await response.json();
  if (!data || typeof data !== 'object') throw new Error('Points server: bad reply');
  const body = data as Record<string, unknown>;
  const awards = Array.isArray(body.awards) ? body.awards : [];
  const points = body.points && typeof body.points === 'object' ? (body.points as Record<string, unknown>) : {};
  return {
    finished: body.finished === true,
    winners: Array.isArray(body.winners) ? body.winners.filter((value): value is string => typeof value === 'string' && HEX64.test(value)) : [],
    awards: awards.flatMap((item: unknown) => {
      if (!item || typeof item !== 'object') return [];
      const { pubkey, reason, points: earned } = item as Record<string, unknown>;
      if (typeof pubkey !== 'string' || !HEX64.test(pubkey) || (reason !== 'win' && reason !== 'zap')) return [];
      return [{ pubkey, reason, points: count(earned) }];
    }),
    totals: Object.fromEntries(Object.entries(points).flatMap(([pubkey, value]) => {
      if (!HEX64.test(pubkey) || !value || typeof value !== 'object') return [];
      const row = value as Record<string, unknown>;
      return [[pubkey, { points: count(row.points), wins: count(row.wins) }]];
    })),
  };
}
