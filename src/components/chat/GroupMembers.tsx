import { Search } from 'lucide-react';
import { type ReactNode, useDeferredValue, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import type { GroupView } from '@/lib/groups/groups';
import { locale, t, tf } from '@/lib/i18n';
import { nicknameOf } from '@/lib/nicknames';

/** Shown before "Show all": enough for most groups. */
const FIRST = 30;
/** From this many on, finding someone takes a search. */
const SEARCH_FROM = 12;

/** A group's people, admins first. Long lists start short and can be searched. */
export function GroupMembers({ group, me, children }: { group: GroupView; me: string; children: (pubkey: string) => ReactNode }) {
  const [term, setTerm] = useState('');
  const [all, setAll] = useState(false);
  const needle = useDeferredValue(term).trim().toLowerCase();
  const searching = group.members.length >= SEARCH_FROM;
  const profiles = useContactProfiles(searching && needle ? group.members : undefined);
  const rank = (pubkey: string) => (pubkey === me ? 0 : group.staff.includes(pubkey) ? 1 : 2);
  const ordered = [...group.members].sort((a, b) => rank(a) - rank(b));
  const names = new Map((profiles.data ?? []).map(({ pubkey, metadata }) => [pubkey, `${nicknameOf(pubkey) ?? ''} ${metadata?.display_name ?? ''} ${metadata?.name ?? ''} ${metadata?.nip05 ?? ''}`.toLowerCase()]));
  const found = needle ? ordered.filter((pubkey) => names.get(pubkey)?.includes(needle)) : ordered;
  const shown = all ? found : found.slice(0, FIRST);
  return (
    <>
      {searching && (
        <div className="relative mb-2">
          <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={term} onChange={(event) => setTerm(event.target.value)} placeholder={t('Search members')} aria-label={t('Search members')} dir="auto" className="h-11 rounded-xl ps-9" />
        </div>
      )}
      <ul className="space-y-1">{shown.map((pubkey) => <li key={pubkey} className="flex items-center gap-1">{children(pubkey)}</li>)}</ul>
      {needle && !found.length && !profiles.isFetching && <p className="px-2 py-3 text-sm text-muted-foreground">{t('No one found.')}</p>}
      {shown.length < found.length && (
        <Button variant="ghost" className="mt-1 h-11 w-full rounded-xl" onClick={() => setAll(true)}>
          {tf('Show all {n}', { n: new Intl.NumberFormat(locale()).format(found.length) })}
        </Button>
      )}
    </>
  );
}
