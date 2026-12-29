import { Loader2, Search, X } from 'lucide-react';
import { useId, useState } from 'react';

import { AuthorName, ProfileAvatar, ProfileEmojiText, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { useDebounced, useProfileSearch } from '@/hooks/useProfileSearch';
import { displayName, shortNpub } from '@/lib/format';
import { t, tf } from '@/lib/i18n';

/** Chosen people, and a search to add more. `bare` leaves the chosen ones to the page around it. */
export function PeoplePicker({ people, onChange, max = 100, bare }: { people: string[]; onChange: (people: string[]) => void; max?: number; bare?: boolean }) {
  const [input, setInput] = useState('');
  const term = useDebounced(input.trim(), 300);
  const search = useProfileSearch(term, term.length > 1);
  const profiles = useContactProfiles(people).data ?? [];
  const id = useId();
  const found = (search.data ?? []).filter(({ pubkey }) => !people.includes(pubkey)).slice(0, 5);
  return (
    <div className="space-y-2">
      {!bare && people.length > 0 && (
        <ul aria-label={t('People')} className="flex flex-wrap gap-2">
          {people.map((pubkey) => (
            <li key={pubkey} className="inline-flex max-w-full items-center gap-2 rounded-full border bg-muted/50 ps-1 text-sm">
              <UserAvatar pubkey={pubkey} className="size-7" />
              <AuthorName pubkey={pubkey} className="min-w-0 truncate" />
              <Button type="button" variant="ghost" size="icon-sm" className="shrink-0 rounded-full pointer-coarse:size-11"
                aria-label={tf('Remove {name}', { name: displayName(pubkey, profiles.find((person) => person.pubkey === pubkey)?.metadata) })} onClick={() => onChange(people.filter((other) => other !== pubkey))}><X /></Button>
            </li>
          ))}
        </ul>
      )}
      {people.length < max && (
        <div className="relative">
          <Search aria-hidden="true" className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor={id} className="sr-only">{t('Add people')}</label>
          <Input id={id} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
            className="ps-9" dir="auto" autoComplete="off" placeholder={t('Name or npub')} />
        </div>
      )}
      {term.length > 1 && (search.isLoading
        ? <p role="status" className="flex items-center gap-2 px-1 py-2 text-sm text-muted-foreground"><Loader2 className="size-4 motion-safe:animate-spin" />{t('Searching…')}</p>
        : found.length ? (
          <ul aria-label={t('Results')}>
            {found.map((person) => (
              <li key={person.pubkey}>
                <button type="button" onClick={() => { onChange([...people, person.pubkey]); setInput(''); }}
                  className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  <ProfileAvatar pubkey={person.pubkey} metadata={person.metadata} emojiTags={person.emojiTags} className="size-9" />
                  <span className="min-w-0">
                    <span dir="auto" className="block truncate font-medium"><ProfileEmojiText text={displayName(person.pubkey, person.metadata)} tags={person.emojiTags} /></span>
                    <span className="block truncate text-xs text-muted-foreground">{shortNpub(person.pubkey)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="px-1 py-2 text-sm text-muted-foreground">{t('No one found.')}</p>)}
    </div>
  );
}
