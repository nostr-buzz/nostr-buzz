import { useQuery } from '@tanstack/react-query';

import { useChatSettings } from '@/hooks/useChatSettings';
import { fetchLinkPreview, linkPreviewsAvailable } from '@/lib/linkPreview';

/** Preview for a link in a message (null if it has none), only while the "Link previews" setting is on. */
export function useLinkPreview(url: string | undefined) {
  const { settings } = useChatSettings();
  const enabled = !!url && settings.linkPreviews && linkPreviewsAvailable();
  const query = useQuery({
    queryKey: ['link-preview', url ?? ''],
    enabled,
    queryFn: ({ signal }) => (url ? fetchLinkPreview(url, AbortSignal.any([signal, AbortSignal.timeout(10_000)])) : null),
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
    retry: false,
  });
  // A disabled query still returns what it cached: turning the setting off must hide cards at once.
  return enabled ? query.data : undefined;
}

/** Links may draw cards: the setting is on and there is a server to ask. */
export function useLinkPreviewsOn(): boolean {
  return useChatSettings().settings.linkPreviews && linkPreviewsAvailable();
}

/** Same, with whether a preview is still being looked up (to hold its place). */
export function useLinkPreviewState(url: string | undefined) {
  const { settings } = useChatSettings();
  const enabled = !!url && settings.linkPreviews && linkPreviewsAvailable();
  const query = useQuery({
    queryKey: ['link-preview', url ?? ''],
    enabled,
    queryFn: ({ signal }) => (url ? fetchLinkPreview(url, AbortSignal.any([signal, AbortSignal.timeout(10_000)])) : null),
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
    retry: false,
  });
  return { data: enabled ? query.data : undefined, loading: enabled && query.isPending };
}
