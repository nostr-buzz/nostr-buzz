import { useSyncExternalStore } from 'react';

import { useChatSettings } from '@/hooks/useChatSettings';
import { aiState, subscribeAi } from '@/lib/ai/model';

/** The browser's own language model: whether it is here or can be downloaded, and is not switched off. */
export function useAi() {
  const { settings: { assistant } } = useChatSettings();
  const state = useSyncExternalStore(subscribeAi, aiState, aiState);
  const supported = state.status !== 'unknown' && state.status !== 'unavailable';
  return { ...state, supported, offered: supported && assistant };
}
