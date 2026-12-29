import { z } from 'zod';

import { PUSH_SERVER } from '@/lib/push/client';
import { sanitizeUrl } from '@/lib/sanitize';
import { t } from '@/lib/i18n';

/**
 * Link previews come from the nostr.buzz server (`/preview`), which fetches the page itself, so
 * websites never see the reader's IP address. Images go through the same server (`/preview/image`).
 */
export interface LinkPreview {
  url: string;
  title?: string;
  description?: string;
  site?: string;
  image?: string;
}

const previewSchema = z.object({
  url: z.string(),
  title: z.string().max(400).optional(),
  description: z.string().max(600).optional(),
  site: z.string().max(200).optional(),
  image: z.string().max(2000).optional(),
});

export const linkPreviewsAvailable = (): boolean => !!PUSH_SERVER;

export async function fetchLinkPreview(url: string, signal?: AbortSignal): Promise<LinkPreview | null> {
  // The scheduled room's unlisted invite can be recognized without sending it to a preview service.
  try {
    const target = new URL(url);
    const path = decodeURIComponent(target.pathname);
    const meetingInvite = /^\/meeting\/[ps]-[a-f0-9]{32}\/?$/i.test(path) ||
      (path.startsWith('/meeting/') && target.hash.startsWith('#plan='));
    if (meetingInvite && (target.origin === location.origin || target.origin === 'https://nostr.buzz')) {
      return { url: target.href, title: t('Scheduled meeting'), site: 'nostr.buzz' };
    }
  } catch { return null; }
  if (!PUSH_SERVER) return null;
  const response = await fetch(`${PUSH_SERVER}/preview?url=${encodeURIComponent(url)}`, { signal });
  if (!response.ok) return null;
  const parsed = previewSchema.safeParse(await response.json());
  if (!parsed.success || (!parsed.data.title && !parsed.data.description)) return null;
  return parsed.data;
}

/** The icon of a link's site, found and passed on by the server. */
export function siteIconUrl(url: string): string | undefined {
  const safe = sanitizeUrl(url);
  return safe && PUSH_SERVER ? `${PUSH_SERVER}/favicon/${new URL(safe).hostname}` : undefined;
}

/** The preview image, loaded through the server (only https images are shown). */
export function previewImageUrl(image: string | undefined): string | undefined {
  const safe = sanitizeUrl(image);
  if (!safe || !PUSH_SERVER) return undefined;
  return `${PUSH_SERVER}/preview/image?url=${encodeURIComponent(safe)}`;
}
