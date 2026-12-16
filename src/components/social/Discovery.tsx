import { Search } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { ProfileEmojiText, ProfileAvatar } from '@/components/chat/UserAvatar';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import type { ContactProfile } from '@/hooks/useContactProfiles';
import { useDebounced, useProfileSearch } from '@/hooks/useProfileSearch';
import { displayName, shortNpub } from '@/lib/format';

import { t } from '@/lib/i18n';
export function ProfileSearchLink({ pubkey, metadata, emojiTags, reason, reasonTags }: ContactProfile & { reason?: string; reasonTags?: readonly string[][] }) {
  return <>
    <Link to={`/${nip19.npubEncode(pubkey)}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg hover:underline focus-visible:outline-ring">
      <ProfileAvatar pubkey={pubkey} metadata={metadata} emojiTags={emojiTags} className="size-9 shrink-0" />
      <span className="min-w-0"><bdi className="block truncate font-semibold"><ProfileEmojiText text={displayName(pubkey, metadata)} tags={emojiTags} /></bdi>
        <bdi className="block truncate text-sm text-muted-foreground">{reason ? <ProfileEmojiText text={reason} tags={reasonTags} /> : metadata?.nip05 || shortNpub(pubkey)}</bdi></span>
    </Link>
    <SocialBlockMenu pubkey={pubkey} />
  </>;
}

export function DiscoverySearch({ initial = '', section }: { initial?: string; section?: string }) {
  const navigate = useNavigate();
  const [input, setInput] = useState(initial);
  const [open, setOpen] = useState(false);
  const query = input.trim();
  const term = useDebounced(query, 300);
  const privateKey = /nsec1/i.test(query);
  const suggest = open && !!query && !query.startsWith('#') && !privateKey;
  const results = useProfileSearch(term, suggest && term === query);
  const pending = term !== query || results.isFetching;
  function submit(destination?: string) {
    if (privateKey) return;
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    const view = destination ?? section ?? (query && !query.startsWith('#') ? 'people' : 'posts');
    if (view !== 'posts' || section === 'posts') params.set('view', view);
    setOpen(false);
    navigate({ pathname: '/social/explore', search: params.toString() });
  }
  return (
    <form role="search" className="relative" onSubmit={event => {
      event.preventDefault();
      submit();
    }} onBlur={event => {
      // The block confirmation is portaled outside the suggestions.
      const next = event.relatedTarget;
      if (!(next instanceof Element) || (!event.currentTarget.contains(next) && !next.closest('[role="alertdialog"]'))) setOpen(false);
    }} onKeyDown={event => { if (event.key === 'Escape' && event.currentTarget.contains(event.target as Node)) setOpen(false); }}>
      <div className="relative">
        <input type="search" name="q" aria-label={t('Search people and posts')} placeholder={t('Search people and posts')} autoComplete="off"
          dir="auto" maxLength={160} value={input} onFocus={() => setOpen(true)}
          onChange={event => { setInput(event.target.value); setOpen(true); }}
          className="h-11 w-full rounded-full border border-transparent bg-muted ps-11 pe-4 text-base outline-none sm:text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:bg-background" />
        <button type="submit" aria-label={t('Search')} className="absolute inset-y-0 start-0 grid w-11 place-items-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-ring">
          <Search aria-hidden="true" className="size-4" />
        </button>
      </div>
      {/* Keep the field focused through a tap: Safari focuses nothing on tap, so the blur above
          closed the list before the tap's click reached a suggestion. */}
      {suggest && <div onPointerDown={event => event.preventDefault()} className="mt-2 rounded-xl border bg-popover p-2 text-popover-foreground shadow-sm">
        <p className="px-2 py-1 text-xs font-semibold text-muted-foreground">{t('People')}</p>
        {term === query && !!results.data?.length ? <ul>{results.data.slice(0, 3).map(person =>
          <li key={person.pubkey} className="flex rounded-lg px-2 py-1.5 hover:bg-accent"><ProfileSearchLink {...person} /></li>
        )}</ul> : <p role="status" className="px-2 py-1 text-sm text-muted-foreground">
          {pending ? t('Searching…') : results.isError ? t('Search relays are unavailable.') : t('No matching profiles found.')}
        </p>}
        <button type="button" onClick={() => submit('people')} className="mt-1 w-full rounded-lg px-2 py-2 text-start text-sm font-semibold hover:bg-accent">{t('See all people results')}</button>
      </div>}
    </form>
  );
}

export function TopicLinks({ topics }: { topics: string[] }) {
  return <ul className="flex flex-wrap gap-2">
    {topics.map(topic => <li key={topic} className="max-w-full">
      <Link to={`/social/explore?q=${encodeURIComponent('#' + topic)}`}
        className="block max-w-full truncate rounded-full bg-muted px-3 py-1.5 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-colors">
        <bdi>#{topic}</bdi>
      </Link>
    </li>)}
  </ul>;
}
