import { createContext } from 'react';

import type { ChatEffect } from '@/lib/dm/conversation';

/** Window event fired on every buzz, so decorative 3D bees can react. */
export const BUZZ_EVENT = 'nostr-buzz:buzz';

export interface BuzzEffectOptions {
  /** Who buzzed (incoming buzzes). */
  from?: string;
  /** Conversation to open when the buzz toast is tapped. */
  conversationId?: string;
  /** True when the current user sent the buzz (gentler feedback, no toast). */
  outgoing?: boolean;
  /** The message an effect was sent on: when it is on screen, the effect comes out of it. */
  messageId?: string;
}

export interface BuzzContextValue {
  /** Shake the app, play the buzz sound and vibrate, honoring user settings. */
  triggerBuzz(options: BuzzEffectOptions): void;
  /**
   * A supporter's effect over the app (a bomb, fireworks, hearts or emoji rain) with its sound and
   * vibration. One plays at a time: another that lands meanwhile arrives as a buzz.
   */
  triggerEffect(effect: ChatEffect, options: BuzzEffectOptions): void;
}

export const BuzzContext = createContext<BuzzContextValue | undefined>(undefined);
