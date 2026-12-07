import type { ReconnectPolicy } from 'livekit-client';

/**
 * How long a call or meeting keeps trying to get back after its connection drops.
 * LiveKit's default gives up after about 45 seconds and waits up to 8 seconds between
 * tries. This keeps trying for a minute and a half, never more than a few seconds apart,
 * so a call survives a tunnel, a VPN switch or a move between Wi-Fi and mobile data, and
 * picks up again soon after the network is back.
 */
export const patientReconnect: ReconnectPolicy = {
  nextRetryDelayInMs({ retryCount, elapsedMs }) {
    if (elapsedMs > 90_000) return null;
    if (retryCount === 0) return 0;
    return Math.min(300 * retryCount * retryCount, 3_000) + Math.random() * 500;
  },
};
