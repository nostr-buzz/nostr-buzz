import { createContext } from 'react';

import type { useStoryFeed } from '@/hooks/useStories';
import type { StorySlide } from '@/lib/social/stories';

interface StoriesValue extends Pick<ReturnType<typeof useStoryFeed>,
  'seen' | 'receiptsEnabled' | 'setReceiptsEnabled' | 'canSendReceipts' | 'isLoading' | 'error' | 'retry'> {
  account?: string;
  follows: ReadonlySet<string>;
  byAuthor: ReadonlyMap<string, StorySlide[]>;
  observeAvatar(element: Element, pubkey: string): () => void;
  openStory(pubkey: string, railAuthors?: string[]): void;
  compose(): void;
}

export const StoriesContext = createContext<StoriesValue | null>(null);
