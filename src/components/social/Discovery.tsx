import { Clock, Hash, Search, X } from 'lucide-react';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { ProfileLink } from '@/components/ProfileLink';
import { ProfileEmojiText, ProfileAvatar } from '@/components/chat/UserAvatar';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { useMutedTerms } from '@/hooks/useBlockList';
import type { ContactProfile } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollowedTopics } from '@/hooks/useLists';
import { useDebounced, useProfileSearch } from '@/hooks/useProfileSearch';
import { useRecentNotes } from '@/hooks/useSocial';
import { displayName, shortNpub } from '@/lib/format';
import { contentWarning, trendingTopics } from '@/lib/social/notes';
import { forgetSearch, readRecentSearches, rememberSearch, subscribeRecentSearches } from '@/lib/social/recentSearches';

import { t } from '@/lib/i18n';
export function ProfileSearchLink({ pubkey, metadata, emojiTags, reason, reasonTags }: ContactProfile & { reason?: string; reasonTags?: readonly string[][] }) {
  return <>
    <ProfileLink pubkey={pubkey} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg hover:underline focus-visible:outline-ring">
      <ProfileAvatar pubkey={pubkey} metadata={metadata} emojiTags={emojiTags} className="size-9 shrink-0" />
      <span className="min-w-0"><bdi className="block truncate font-semibold"><ProfileEmojiText text={displayName(pubkey, metadata)} tags={emojiTags} /></bdi>
        <bdi className="block truncate text-sm text-muted-foreground">{reason ? <ProfileEmojiText text={reason} tags={reasonTags} /> : metadata?.nip05 || shortNpub(pubkey)}</bdi></span>
    </ProfileLink>
    <SocialBlockMenu pubkey={pubkey} />
  </>;
}

const TOPIC = /^[\p{L}\p{M}\p{N}_-]{1,64}$/u;

/**
 * Hashtags to offer for what is typed: the one typed after `#`, then topics the account follows
 * and the ones people are posting with now. A plain word only matches known topics.
 */
function useTopicSuggestions(query: string, enabled: boolean): string[] {
  const word = query.replace(/^#/, '').normalize('NFKC').toLowerCase();
  const valid = enabled && TOPIC.test(word);
  const followed = useFollowedTopics();
  const { hashtags: muted } = useMutedTerms();
  // The same recent posts the Topics tab and the side column read, so this is mostly cached.
  const recent = useRecentNotes(valid);
  const trending = useMemo(() => trendingTopics(recent.events.filter(event => !contentWarning(event))).map(item => item.topic), [recent.events]);
  return useMemo(() => {
    if (!valid) return [];
    const known = [...new Set([...followed, ...trending])].filter(topic => !muted.includes(topic) && topic.includes(word));
    const ranked = [...known.filter(topic => topic.startsWith(word)), ...known.filter(topic => !topic.startsWith(word))];
    return [...new Set([...(query.startsWith('#') ? [word] : []), ...ranked])].slice(0, 4);
  }, [valid, followed, trending, muted, word, query]);
}

const row = 'flex min-h-11 w-full min-w-0 items-center gap-3 rounded-lg px-2 py-2 text-start text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring';

export function DiscoverySearch({ initial = '', section }: { initial?: string; section?: string }) {
  const navigate = useNavigate();
  const owner = useCurrentUser().user?.pubkey;
  const [input, setInput] = useState(initial);
  const [open, setOpen] = useState(false);
  const query = input.trim();
  const term = useDebounced(query, 300);
  const privateKey = /nsec1/i.test(query);
  const suggest = open && !!query && !privateKey;
  const people = suggest && !query.startsWith('#');
  const results = useProfileSearch(term, people && term === query);
  const pending = term !== query || results.isFetching;
  const topics = useTopicSuggestions(query, suggest);
  const recent = useSyncExternalStore(subscribeRecentSearches, () => readRecentSearches(owner), () => readRecentSearches(owner));
  function run(text: string, destination?: string) {
    if (/nsec1/i.test(text)) return;
    const params = new URLSearchParams();
    if (text) params.set('q', text);
    const view = destination ?? section ?? (text && !text.startsWith('#') ? 'people' : 'posts');
    if (view !== 'posts' || section === 'posts') params.set('view', view);
    // Kept under the signed-in account only; nothing is stored while signed out.
    rememberSearch(owner, text);
    setInput(text);
    setOpen(false);
    navigate({ pathname: '/social/explore', search: params.toString() });
  }
  const submit = (destination?: string) => run(query, destination);
  // A hashtag opens its posts; the Topics tab would only list topic names.
  const openTopic = (topic: string) => run('#' + topic, section === 'topics' ? 'posts' : undefined);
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
      {open && !query && recent.length > 0 && <div onPointerDown={event => event.preventDefault()} className="mt-2 rounded-xl border bg-popover p-2 text-popover-foreground shadow-sm">
        <div className="flex items-center justify-between gap-2 ps-2">
          <p className="text-xs font-semibold text-muted-foreground">{t('Recent')}</p>
          <button type="button" onClick={() => forgetSearch(owner)} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">{t('Clear all')}</button>
        </div>
        <ul>{recent.map(item =>
          <li key={item} className="flex items-center gap-1">
            <button type="button" onClick={() => run(item)} className={row}>
              <Clock aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <bdi className="min-w-0 truncate">{item}</bdi>
            </button>
            <button type="button" onClick={() => forgetSearch(owner, item)} aria-label={`${t('Remove')}: ${item}`} title={t('Remove')}
              className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
              <X aria-hidden="true" className="size-4" />
            </button>
          </li>)}</ul>
      </div>}
      {(people || topics.length > 0) && <div onPointerDown={event => event.preventDefault()} className="mt-2 rounded-xl border bg-popover p-2 text-popover-foreground shadow-sm">
        {topics.length > 0 && <>
          <p className="px-2 py-1 text-xs font-semibold text-muted-foreground">{t('Topics')}</p>
          <ul className={people ? 'mb-1' : undefined}>{topics.map(topic =>
            <li key={topic}>
              <button type="button" onClick={() => openTopic(topic)} className={row}>
                <Hash aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <bdi className="min-w-0 truncate font-semibold">#{topic}</bdi>
              </button>
            </li>)}</ul>
        </>}
        {people && <>
          <p className="px-2 py-1 text-xs font-semibold text-muted-foreground">{t('People')}</p>
          {term === query && !!results.data?.length ? <ul>{results.data.slice(0, 3).map(person =>
            <li key={person.pubkey} className="flex rounded-lg px-2 py-1.5 hover:bg-accent"><ProfileSearchLink {...person} /></li>
          )}</ul> : <p role="status" className="px-2 py-1 text-sm text-muted-foreground">
            {pending ? t('Searching…') : results.isError ? t('Search relays are unavailable.') : t('No matching profiles found.')}
          </p>}
          <button type="button" onClick={() => submit('people')} className="mt-1 w-full rounded-lg px-2 py-2 text-start text-sm font-semibold hover:bg-accent">{t('See all people results')}</button>
        </>}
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
