import { ProfileLink } from '@/components/ProfileLink';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Eye, UserRound } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ReactNode, Suspense, useCallback, useId, useMemo, useRef, useState } from 'react';
import { useLocation, useMatch } from 'react-router-dom';

import { AuthorName } from '@/components/chat/UserAvatar';
import { HighlightToggle } from '@/components/social/StoryHighlights';
import { StoryViewer } from '@/components/social/StoryViewer';
import { StoriesContext } from '@/contexts/StoriesContext';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useStoryFeed, useStoryHighlights } from '@/hooks/useStories';
import { t, tf } from '@/lib/i18n';
import { addressOf, isPersonPath, useAddressOwner } from '@/lib/profilePath';
import type { StorySlide } from '@/lib/social/stories';
import { lazy } from '@/lib/lazy';

// Loads when a story is being made: the app starts without it.
const StoryComposer = lazy(() => import('@/components/social/StoryComposer').then(module => ({ default: module.StoryComposer })));

function sameKeys(a: string[], b: string[]) {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

/** One viewport observer and one sorted set of extra authors for the entire social surface. */
function useVisibleAuthors() {
  const [authors, setAuthors] = useState<string[]>([]);
  const targets = useRef(new Map<Element, { pubkey: string; visible: boolean }>());
  const observer = useRef<IntersectionObserver>(undefined);
  const update = useCallback(() => {
    const next = [...new Set([...targets.current.values()].filter(item => item.visible).map(item => item.pubkey))].sort();
    setAuthors(previous => sameKeys(previous, next) ? previous : next);
  }, []);
  const observeAvatar = useCallback((element: Element, pubkey: string) => {
    const items = targets.current;
    const visible = typeof IntersectionObserver === 'undefined';
    items.set(element, { pubkey, visible });
    if (visible) update();
    else {
      observer.current ??= new IntersectionObserver(entries => {
        for (const entry of entries) {
          const item = items.get(entry.target);
          if (item) item.visible = entry.isIntersecting;
        }
        update();
      }, { rootMargin: '200px' });
      observer.current.observe(element);
    }
    return () => {
      const wasVisible = items.get(element)?.visible;
      items.delete(element);
      observer.current?.unobserve(element);
      if (!items.size) { observer.current?.disconnect(); observer.current = undefined; }
      if (wasVisible) update();
    };
  }, [update]);
  return { authors, observeAvatar };
}

function profileAuthor(identifier?: string) {
  if (!identifier || !/^(npub|nprofile)1/i.test(identifier)) return;
  try {
    const decoded = nip19.decode(identifier);
    if (decoded.type === 'npub') return decoded.data;
    if (decoded.type === 'nprofile') return decoded.data.pubkey;
  } catch { /* Invalid identifiers are handled by the route. */ }
}

type Panel = { route: string } & ({ type: 'compose' } | { type: 'view'; pubkey: string; initialId: string; railAuthors?: string[] });
const noSlides: StorySlide[] = [];

export function StoriesProvider({ children }: { children: ReactNode }) {
  const { user } = useCurrentUser();
  const { pathname } = useLocation();
  const chat = useMatch('/chat/:id');
  const settings = useMatch('/settings');
  const social = useMatch('/social/*');
  const identifier = useMatch('/:nip19')?.params.nip19;
  const messenger = pathname === '/' || !!chat;
  const permalink = /^(?:note|nevent|naddr)1/i.test(identifier ?? '') || isPersonPath(pathname);
  if (!social && !permalink && !(user && (messenger || settings))) return children;
  return <AccountStories key={user?.pubkey ?? 'guest'} account={user?.pubkey} messenger={messenger} identifier={identifier}>
    {children}
  </AccountStories>;
}

function AccountStories({ account, messenger, identifier, children }: {
  account?: string; messenger: boolean; identifier?: string; children: ReactNode;
}) {
  const { key: route, search } = useLocation();
  const named = useAddressOwner(addressOf(identifier));
  const profile = useMemo(() => {
    const list = new URLSearchParams(search).get('list');
    if (list !== 'following' && list !== 'followers') return named ?? profileAuthor(identifier);
  }, [identifier, named, search]);
  const blocked = useBlockedSet();
  const { data: followList } = useFollows(account);
  const follows = useMemo(() => new Set(followList), [followList]);
  const { authors, observeAvatar } = useVisibleAuthors();
  const [panel, setPanel] = useState<Panel | null>(null);
  if (panel && panel.route !== route) setPanel(null);
  const viewing = panel?.type === 'view' && panel.route === route ? panel : null;
  const viewingAuthor = messenger || viewing?.railAuthors ? undefined : viewing?.pubkey;
  const discovered = useMemo(() => {
    const keys = new Set(authors);
    if (profile) keys.add(profile);
    if (viewingAuthor) keys.add(viewingAuthor);
    return [...keys].filter(key => key !== account && !follows.has(key) && !blocked.has(key)).sort();
  }, [authors, profile, viewingAuthor, account, follows, blocked]);
  // Keep the last publicly visible authors when entering Messenger. Looking at a DM never
  // adds its peer to a public relay filter, including when opening that peer's story.
  const [publicAuthors, setPublicAuthors] = useState<string[]>([]);
  if (!messenger && !sameKeys(publicAuthors, discovered)) setPublicAuthors(discovered);
  const { slides, seen, markSeen, viewers, receiptsEnabled, setReceiptsEnabled, canSendReceipts, isLoading, error, retry } = useStoryFeed(publicAuthors);
  const byAuthor = useMemo(() => {
    const groups = new Map<string, StorySlide[]>();
    for (const slide of slides) {
      if (blocked.has(slide.pubkey)) continue;
      const group = groups.get(slide.pubkey);
      if (group) group.push(slide);
      else groups.set(slide.pubkey, [slide]);
    }
    return groups; // Keep the sequence order supplied by the feed.
  }, [slides, blocked]);

  const openStory = useCallback((pubkey: string, railAuthors?: string[]) => {
    const group = byAuthor.get(pubkey);
    if (!group?.length) return;
    const initial = (pubkey !== account && group.find(slide => !seen.has(slide.id))) || group[0];
    setPanel({ route, type: 'view', pubkey, initialId: initial.id, railAuthors });
  }, [account, byAuthor, route, seen]);
  const playing = useMemo(() => {
    if (!viewing) return noSlides;
    if (!viewing.railAuthors) return byAuthor.get(viewing.pubkey) ?? noSlides;
    // Freeze the rail order on open. A read can move an author on the rail while playback
    // continues in order. Blocking or unfollowing still removes that author's group.
    return viewing.railAuthors.filter(key => key === account || follows.has(key))
      .flatMap(key => byAuthor.get(key) ?? noSlides);
  }, [viewing, byAuthor, account, follows]);
  const compose = useCallback(() => { if (account) setPanel({ route, type: 'compose' }); }, [account, route]);
  const close = useCallback(() => setPanel(null), []);
  const value = useMemo(() => ({
    account, follows, byAuthor, seen, observeAvatar, openStory, compose, receiptsEnabled, setReceiptsEnabled,
    canSendReceipts, isLoading, error, retry,
  }), [account, follows, byAuthor, seen, observeAvatar, openStory, compose, receiptsEnabled, setReceiptsEnabled,
    canSendReceipts, isLoading, error, retry]);

  return <StoriesContext.Provider value={value}>
    {children}
    {panel?.type === 'compose' && panel.route === route && account &&
      <Suspense fallback={null}><StoryComposer onPublished={slide => { if (slide.pubkey === account) retry(); }} onClose={close} /></Suspense>}
    {viewing && <LiveStoryDialog account={account} initialId={viewing.initialId}
      stories={playing} markSeen={markSeen} viewers={viewers} blocked={blocked} onClose={close} />}
  </StoriesContext.Provider>;
}

function LiveStoryDialog({ account, initialId, stories, markSeen, viewers, blocked, onClose }: {
  account?: string; initialId: string; stories: StorySlide[];
  markSeen: (slide: StorySlide) => void;
  viewers: ReadonlyMap<string, ReadonlySet<string>>; blocked: ReadonlySet<string>; onClose: () => void;
}) {
  const highlights = useStoryHighlights(stories.some(slide => slide.pubkey === account) ? account : undefined);
  const onSeen = useCallback((id: string) => {
    const slide = stories.find(item => item.id === id);
    if (slide && slide.expiresAt * 1000 > Date.now()) markSeen(slide);
  }, [stories, markSeen]);
  return <StoryViewer stories={stories} initialId={initialId} onSeen={onSeen} onClose={onClose}
    renderActions={slide => <>
      <ProfileLink className="social-story-action" pubkey={slide.pubkey} onClick={onClose}>
        <UserRound aria-hidden="true" />{t('View profile')}
      </ProfileLink>
      {slide.pubkey === account && <>
        <HighlightToggle slide={slide} account={account} highlights={highlights} />
        <StoryViewers viewers={viewers.get(slide.id)} blocked={blocked} />
      </>}
    </>} />;
}

function StoryViewers({ viewers, blocked }: { viewers?: ReadonlySet<string>; blocked: ReadonlySet<string> }) {
  const [show, setShow] = useState(false);
  const id = useId();
  const keys = useMemo(() => Array.from(viewers ?? []).filter(key => !blocked.has(key)).sort(), [viewers, blocked]);
  return <>
    <button type="button" className="social-story-action" aria-controls={id} aria-expanded={show} onClick={() => setShow(!show)}>
      <Eye aria-hidden="true" />{tf('Viewers ({n})', { n: keys.length })}
    </button>
    <ScrollArea asChild className="basis-full" hidden={!show}>
      <div id={id} hidden={!show} className="max-h-28 rounded-lg bg-black/70 px-3 py-2 text-center">
        {show && (keys.length ? <ul>{keys.map(key => <li key={key}><AuthorName pubkey={key} /></li>)}</ul>
          : t('No private view receipts yet.'))}
      </div>
    </ScrollArea>
  </>;
}
