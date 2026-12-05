import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools/pure';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { acceptSocialEvent } from '@/hooks/useLiveSocialEvents';
import { type CustomEmoji } from '@/lib/customEmoji';
import { newerEmojiEvent, sameLibraryItem, type EmojiPack } from '@/lib/emojiPacks';
import { t } from '@/lib/i18n';
import { signInteraction } from '@/lib/social/signInteraction';

type Change = { type: 'library'; item: string[]; add: boolean } |
  { type: 'pack'; identifier: string; title: string; emojis: CustomEmoji[]; original?: EmojiPack };

export function useEmojiPackActions(relays: string[], knownList?: NostrEvent) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const client = useQueryClient();

  return useMutation({
    scope: { id: 'emoji-packs:' + user?.pubkey },
    mutationFn: async (change: Change) => {
      if (!user) throw new Error(t('You need to be logged in.'));
      const owner = user.pubkey;
      const kind = change.type === 'pack' ? 30030 : 10030;
      const previous = change.type === 'pack' ? change.original?.event : knownList;
      if (previous && previous.pubkey !== owner) throw new Error(t('The signing account changed.'));
      const identifier = change.type === 'pack' ? change.identifier : undefined;
      const filter: NostrFilter = { kinds: [kind], authors: [owner], limit: 1 };
      if (identifier !== undefined) filter['#d'] = [identifier];
      const cacheKey = ['emoji-pack-revision', owner, kind, identifier ?? ''];
      let latest = client.getQueryData<NostrEvent>(cacheKey);
      if (previous && newerEmojiEvent(previous, latest)) latest = previous;

      // A relay timeout is not an empty list. Keep opaque private content and unrelated tags.
      const signal = AbortSignal.timeout(4500);
      let answered = false;
      await Promise.all(relays.map(async url => {
        try {
          for await (const msg of nostr.relay(url).req([filter], { signal })) {
            if (msg[0] === 'EOSE') { answered = true; break; }
            if (msg[0] !== 'EVENT') continue;
            const event = msg[2];
            if (event.pubkey === owner && event.kind === kind &&
                (identifier === undefined || event.tags.find(([k]) => k === 'd')?.[1] === identifier) &&
                newerEmojiEvent(event, latest) && verifyEvent(event)) latest = event;
          }
        } catch { /* Other relays can still complete this read. */ }
      }));
      if (!answered) throw new Error(t('Could not read your emoji data. Try again.'));
      let tags = latest?.tags ?? [];
      if (change.type === 'library') {
        const matches = (tag: string[]) => sameLibraryItem(tag, change.item);
        if (tags.some(matches) === change.add) {
          if (latest) acceptSocialEvent(nostr, latest);
          return;
        }
        tags = change.add ? [...tags, change.item] : tags.filter(tag => !matches(tag));
      } else {
        tags = [
          ...tags.filter(([key]) => !['d', 'title', 'name', 'emoji'].includes(key)),
          ['d', change.identifier], ['title', change.title], ['name', change.title],
          ...change.emojis.map(({ shortcode, url, address }) => address ? ['emoji', shortcode, url, address] : ['emoji', shortcode, url]),
        ];
        // A relay may have accepted the previous publish even if its acknowledgment was lost.
        if (latest && JSON.stringify(tags) === JSON.stringify(latest.tags)) {
          acceptSocialEvent(nostr, latest);
          return;
        }
        if (latest?.id !== change.original?.event.id) throw new Error(t('This pack changed. Reopen it to edit the latest version.'));
      }
      const signed = await signInteraction(user, { kind, content: latest?.content ?? '', tags,
        created_at: Math.max(Math.floor(Date.now() / 1000), (latest?.created_at ?? 0) + 1) });
      await nostr.event(signed, { signal: AbortSignal.timeout(8000) });
      client.setQueryData(cacheKey, signed);
      acceptSocialEvent(nostr, signed);
      if (kind === 30030) void client.invalidateQueries({ queryKey: ['custom-emoji-packs'] });
    },
  });
}
