import { useContext } from 'react';

import { MediaViewerContext, type MediaViewerValue } from '@/contexts/MediaViewerContext';

const NONE: MediaViewerValue = { open: () => undefined };

/** Opens pictures and videos in the in-app viewer. */
export function useMediaViewer(): MediaViewerValue {
  return useContext(MediaViewerContext) ?? NONE;
}
