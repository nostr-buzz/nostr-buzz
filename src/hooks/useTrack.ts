import { createContext } from 'react';

import { type Track, usePlayer } from '@/lib/media/player';

/** What plays after a song started from a list: the rest of that list. */
export const PlayQueue = createContext<readonly Track[] | undefined>(undefined);

/** Whether this is the song playing now, and how it goes. */
export function useTrack(key: string) {
  const { queue, index, playing, waiting, failed } = usePlayer();
  const here = queue[index]?.key === key;
  return { here, playing: here && playing, waiting: here && waiting, failed: here && failed };
}
