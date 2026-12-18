import type { ConnectionQuality } from 'livekit-client';

/** How well a connection carries the call, as the media server measures it. */
export type LinkQuality = 'excellent' | 'good' | 'poor' | 'lost';

const fromServer: Record<`${ConnectionQuality}`, LinkQuality | undefined> = {
  excellent: 'excellent', good: 'good', poor: 'poor', lost: 'lost', unknown: undefined,
};

/** The server's latest report on a participant, or nothing before its first one. */
export const linkQualityOf = (quality: ConnectionQuality) => fromServer[`${quality}`];

export const weakLink = (quality?: LinkQuality) => quality === 'poor' || quality === 'lost';

export const qualityRank: Record<LinkQuality, number> = { lost: 0, poor: 1, good: 2, excellent: 3 };
