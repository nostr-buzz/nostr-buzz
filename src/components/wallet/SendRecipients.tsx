import { useMemo } from 'react';

import { ProfileAvatar, ProfileEmojiText } from '@/components/chat/UserAvatar';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { displayName, searchName } from '@/lib/format';
import { t } from '@/lib/i18n';

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_SHOWN = 30;

/**
 * People the user follows who can be paid: each has a Lightning address in their profile.
 * Typing a name or an address narrows the list; picking a row continues with that address.
 */
export function SendRecipients({ term, onPick }: { term: string; onPick: (address: string) => void }) {
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  const profiles = useContactProfiles(follows.data);
  const people = useMemo(() => {
    const needle = term.trim().toLowerCase();
    return (profiles.data ?? []).flatMap((profile) => {
      const address = profile.metadata?.lud16?.trim();
      if (!address || !ADDRESS.test(address) || profile.pubkey === user?.pubkey) return [];
      const name = displayName(profile.pubkey, profile.metadata);
      if (needle && !searchName(profile.pubkey, profile.metadata).toLowerCase().includes(needle) && !address.toLowerCase().includes(needle)) return [];
      return [{ ...profile, name, address }];
    }).sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_SHOWN);
  }, [profiles.data, term, user?.pubkey]);

  if (!people.length) return null;
  return (
    <section aria-label={t('People')}>
      <h3 className="px-1 pb-1.5 text-sm font-semibold text-muted-foreground">{t('People')}</h3>
      <ScrollArea className="max-h-64 rounded-xl border">
        <ul className="divide-y">
          {people.map(person => (
            <li key={person.pubkey}>
              <button type="button" onClick={() => onPick(person.address)}
                className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-start hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                <ProfileAvatar pubkey={person.pubkey} metadata={person.metadata} emojiTags={person.emojiTags} className="size-10 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="block truncate font-medium"><ProfileEmojiText text={person.name} tags={person.emojiTags ?? []} /></span>
                  <span dir="ltr" className="block truncate text-start text-sm text-muted-foreground rtl:text-end">{person.address}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </ScrollArea>
    </section>
  );
}
