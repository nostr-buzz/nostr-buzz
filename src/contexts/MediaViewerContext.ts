import { createContext } from 'react';

export interface ViewerItem {
  kind: 'image' | 'video';
  /** The original address (downloaded as a blob for viewing) or an existing blob: URL. */
  src: string;
  /** File name for saving. */
  name?: string;
}

export interface MediaViewerValue {
  /** Opens the full-screen viewer on `items[index]`; the others are a swipe away. */
  open(items: ViewerItem[], index?: number): void;
}

export const MediaViewerContext = createContext<MediaViewerValue | null>(null);
