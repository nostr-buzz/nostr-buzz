import { createContext } from 'react';

import type { ChatMessage } from '@/lib/dm/types';

/** The photos of the album a tile is drawn in, oldest first: the viewer pages through them. */
export const AlbumContext = createContext<readonly ChatMessage[] | undefined>(undefined);
