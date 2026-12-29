import { t } from '@/lib/i18n';
import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';
import { useCallback } from 'react';

import { cachedAuthor, rememberAuthor } from '@/lib/authorCache';
import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { type CustomEmoji, emojiTagsForText, readCustomEmoji } from '@/lib/customEmoji';
import type { Birthday } from '@/lib/profileExtras';
import { nowSeconds } from '@/lib/dm/nip17';
import { uniqueRelays } from '@/lib/dm/relays';
import { tokenizeEmojiMessage } from '@/lib/messageParts';

/**
 * Changes some profile fields (kind 0) and publishes the result. Starts from the newest
 * profile on the relays, so fields other apps added are kept. An empty value removes a field.
 * Old names of fields (NIP-24) are dropped, and `name` is always there when there is any name.
 */
export function useUpdateProfile() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const discovery = useDiscoveryRelays();
  const queryClient = useQueryClient();

  return useCallback(
    async (patch: Record<string, string | boolean | Birthday | string[][] | undefined>, emojiPack?: readonly CustomEmoji[]): Promise<Record<string, unknown>> => {
      if (!user) throw new Error(t('You need to be logged in.'));
      const relays = uniqueRelays([...config.relayMetadata.relays.filter((relay) => relay.write).map((relay) => relay.url), ...discovery]);
      const events = await nostr.query([{ kinds: [0], authors: [user.pubkey], limit: 1 }], { signal: AbortSignal.timeout(6000), relays });
      const cached = cachedAuthor(queryClient, user.pubkey)?.event;
      const latest = [...events, ...(cached ? [cached] : [])]
        .filter((event) => event.kind === 0 && event.pubkey === user.pubkey && verifyEvent(event))
        .sort((a, b) => b.created_at - a.created_at)[0];

      let base: Record<string, unknown> = {};
      try {
        const parsed: unknown = latest ? JSON.parse(latest.content) : {};
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) base = parsed as Record<string, unknown>;
      } catch {
        base = {};
      }
      const next: Record<string, unknown> = { ...base };
      for (const [field, value] of Object.entries(patch)) {
        if (Array.isArray(value) ? value.length : value) next[field] = value;
        else delete next[field];
      }
      if (!next.display_name && typeof next.displayName === 'string' && !('display_name' in patch)) next.display_name = next.displayName;
      if (!next.name && typeof next.username === 'string' && !('name' in patch)) next.name = next.username;
      delete next.displayName;
      delete next.username;
      if (!next.name && next.display_name) next.name = next.display_name;

      let tags = latest?.tags ?? [];
      if (emojiPack) {
        // Existing definitions belong to this profile, even if a pack uses the same shortcode.
        const definitions = [...readCustomEmoji(tags), ...emojiPack];
        const used = new Map<string, string[]>();
        for (const field of [next.name, next.display_name, next.about]) {
          if (typeof field !== 'string') continue;
          const prose = tokenizeEmojiMessage(field).filter(part => part.type === 'text').map(part => part.value).join('\n');
          for (const tag of emojiTagsForText(prose, definitions)) used.set(tag[1], tag);
        }
        tags = [...tags.filter(([name]) => name !== 'emoji'), ...used.values()];
      }
      const event = await user.signer.signEvent({
        kind: 0,
        content: JSON.stringify(next),
        tags,
        created_at: Math.max(nowSeconds(), (latest?.created_at ?? 0) + 1),
      });
      await nostr.event(event, { relays, signal: AbortSignal.timeout(10_000) });
      rememberAuthor(queryClient, user.pubkey, event);
      await queryClient.invalidateQueries({ queryKey: ['nostr', 'contact-profiles'] });
      return next;
    },
    [user, config.relayMetadata.relays, discovery, nostr, queryClient],
  );
}
