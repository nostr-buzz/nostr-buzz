import type { NostrMetadata } from '@nostrify/nostrify';
import { useQueryClient } from '@tanstack/react-query';
import { Award, Bell, BookOpen, ChevronRight, Compass, LayoutGrid, Link2, MessageCircle, Music, Search, Settings, Video, Wallet, X, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { CustomEmojiText } from '@/components/CustomEmoji';
import { ProfileLink } from '@/components/ProfileLink';
import { HiveIcon } from '@/components/brand/HiveIcon';
import { MessageSearchResults } from '@/components/chat/MessageSearchResults';
import { AuthorName, ConversationAvatar, ConversationTitle, ProfileAvatar, ProfileEmojiText } from '@/components/chat/UserAvatar';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useArticles } from '@/hooks/useArticles';
import { useDM } from '@/hooks/useDM';
import { useDebounced, useProfileSearch } from '@/hooks/useProfileSearch';
import { chatPath } from '@/lib/chatPath';
import { displayName, searchName, shortNpub } from '@/lib/format';
import { GLOBAL_SEARCH_EVENT } from '@/lib/globalSearch';
import { t, tf } from '@/lib/i18n';
import { MORE_PATH } from '@/lib/keptPages';
import { nostrLinkTarget } from '@/lib/nostrLinks';
import { findMessageHits, foldText } from '@/lib/search';
import { articleRoute } from '@/lib/social/articles';
import { contentWarning } from '@/lib/social/notes';
import { isAppleTouchDevice } from '@/lib/visualViewport';

const rowClass = 'flex min-h-11 w-full items-center gap-3 rounded-xl px-2 py-2 text-start transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="px-3 pt-3 pb-1 text-xs font-bold tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

const PLACES: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/', label: 'Chats', icon: MessageCircle },
  { to: '/social', label: 'Hive', icon: HiveIcon },
  { to: MORE_PATH, label: 'More', icon: LayoutGrid },
  { to: '/social/explore', label: 'Explore', icon: Compass },
  { to: '/social/notifications', label: 'Notifications', icon: Bell },
  { to: '/social/reads', label: 'Reads', icon: BookOpen },
  { to: '/social/music', label: 'Music', icon: Music },
  { to: '/social/badges', label: 'Badges', icon: Award },
  { to: '/meeting', label: 'Meeting', icon: Video },
  { to: '/wallet', label: 'Wallet', icon: Wallet },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function placeNames(place: typeof PLACES[number]) {
  const labels = place.to === '/' ? [place.label, 'Messages', 'Messenger'] : [place.label];
  return labels.flatMap(label => [foldText(t(label)), foldText(label)]);
}

function postsPath(query: string) {
  return `/social/explore?${new URLSearchParams({ q: query, view: 'posts' })}`;
}

function Places({ needle, close }: { needle: string; close: () => void }) {
  const places = PLACES.filter(place => !needle || placeNames(place).some(name => name.includes(needle)));
  if (!places.length) return null;
  return (
    <Group title={t('Go to')}>
      <ul>{places.map(({ to, label, icon: Icon }) => (
        <li key={to}><Link to={to} onClick={close} className={rowClass}>
          <span className="relative grid size-9 shrink-0 place-items-center rounded-full bg-muted"><Icon aria-hidden="true" className="size-4" /></span>
          <span className="font-medium">{t(label)}</span>
        </Link></li>
      ))}</ul>
    </Group>
  );
}

/** A pasted Nostr link (nostr:, a bare id, or a web link with one): opened rather than searched for. */
function OpenLink({ path, close }: { path: string; close: () => void }) {
  return (
    <Group title={t('Link')}>
      <ul><li><Link to={path} onClick={close} className={rowClass}>
        <span className="relative grid size-9 shrink-0 place-items-center rounded-full bg-primary/15 text-amber-800 dark:text-amber-300"><Link2 aria-hidden="true" className="size-4" /></span>
        <span className="min-w-0 flex-1 font-medium">{t('Open this link')}</span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </Link></li></ul>
    </Group>
  );
}

/** Everything that matches: chats and messages on this device, people on the search relays, loaded articles. */
function Results({ query, close }: { query: string; close: () => void }) {
  const { conversations } = useDM();
  const queryClient = useQueryClient();
  const needle = foldText(query);
  const term = useDebounced(query, 300);
  const people = useProfileSearch(term, !/nsec1/i.test(query));
  const { articles } = useArticles();

  const chats = useMemo(() => {
    const nameOf = (pubkey: string) =>
      foldText(searchName(pubkey, queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata));
    return conversations.filter(c =>
      (c.isSelf && foldText(t('Saved messages')).includes(needle)) ||
      (c.subject && foldText(c.subject).includes(needle)) ||
      c.participants.some(pubkey => nameOf(pubkey).includes(needle))).slice(0, 5);
  }, [conversations, needle, queryClient]);
  const messages = useMemo(() => findMessageHits(conversations, query).slice(0, 5), [conversations, query]);
  const reads = useMemo(() => articles.filter(article => !contentWarning(article.event) &&
    foldText([article.title, article.summary, ...article.topics].join(' ')).includes(needle)).slice(0, 4), [articles, needle]);
  const searching = term !== query || people.isFetching;

  return (
    <>
      {chats.length > 0 && (
        <Group title={t('Chats')}>
          <ul>{chats.map(conversation => (
            <li key={conversation.id}><Link to={chatPath(conversation.id)} onClick={close} className={rowClass}>
              <ConversationAvatar conversation={conversation} className="size-10 shrink-0" />
              <ConversationTitle conversation={conversation} className="min-w-0 flex-1 truncate font-semibold" />
            </Link></li>
          ))}</ul>
        </Group>
      )}
      <MessageSearchResults hits={messages} query={query} onSelect={close} />
      <Group title={t('People')}>
        {term === query && people.data?.length ? (
          <ul>{people.data.slice(0, 5).map(person => (
            <li key={person.pubkey}><ProfileLink pubkey={person.pubkey} onClick={close} className={rowClass}>
              <ProfileAvatar {...person} className="size-10 shrink-0" />
              <span className="min-w-0">
                <bdi className="block truncate font-semibold"><ProfileEmojiText text={displayName(person.pubkey, person.metadata)} tags={person.emojiTags} /></bdi>
                <bdi className="block truncate text-sm text-muted-foreground">{person.metadata?.nip05 || shortNpub(person.pubkey)}</bdi>
              </span>
            </ProfileLink></li>
          ))}</ul>
        ) : (
          <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
            {searching ? t('Searching…') : people.isError ? t('Search relays are unavailable.') : t('No matching profiles found.')}
          </p>
        )}
      </Group>
      {reads.length > 0 && (
        <Group title={t('Articles')}>
          <ul>{reads.map(article => (
            <li key={article.event.id}><Link to={articleRoute(article)} onClick={close} className={rowClass}>
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted"><BookOpen aria-hidden="true" className="size-4" /></span>
              <span className="min-w-0">
                <span dir="auto" className="block truncate font-semibold"><CustomEmojiText text={article.title} tags={article.event.tags} /></span>
                <AuthorName pubkey={article.event.pubkey} className="block truncate text-sm text-muted-foreground" />
              </span>
            </Link></li>
          ))}</ul>
        </Group>
      )}
      <Group title={t('Posts')}>
        <Link to={postsPath(query)} onClick={close} className={rowClass}>
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted"><Search aria-hidden="true" className="size-4" /></span>
          <span className="min-w-0 flex-1 truncate font-medium">{tf('Posts with “{q}”', { q: query })}</span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      </Group>
    </>
  );
}

/** Move between the search field and the actual result links in their displayed order. */
function moveResultFocus(event: ReactKeyboardEvent<HTMLDivElement>) {
  if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const targets = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input[type="text"], a[href]'));
  const current = targets.findIndex(target => target === event.target);
  if (current < 0) return;
  const next = targets[current + (event.key === 'ArrowDown' ? 1 : -1)];
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

/**
 * One search for the whole app, opened by its buttons or Ctrl/⌘ K: chats, messages, people,
 * articles, posts, and the sections themselves. Mounted once, beside the routes.
 */
export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState('');
  const query = input.trim().slice(0, 160);
  const navigate = useNavigate();
  // Links can be longer than a search: an nevent or naddr with relays in it.
  const link = useMemo(() => nostrLinkTarget(input), [input]);
  const linkPath = link && 'path' in link ? link.path : undefined;
  const privateKey = /nsec1/i.test(input);

  useEffect(() => {
    const show = (event: Event) => {
      if (open) return;
      const target = event instanceof CustomEvent && event.detail instanceof HTMLElement ? event.detail : document.activeElement;
      opener.current = target instanceof HTMLElement ? target : null;
      setInput('');
      setOpen(true);
    };
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        show(event);
      }
    };
    window.addEventListener(GLOBAL_SEARCH_EVENT, show);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(GLOBAL_SEARCH_EVENT, show);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // With the iPhone keyboard up, a swipe on the results moved the whole page (and the sheet
  // chasing it) instead of the list. Like native search screens, a vertical swipe on the sheet
  // puts the keyboard away instead; the list then scrolls normally.
  useEffect(() => {
    if (!open) return;
    const holdPage = isAppleTouchDevice();
    let start: { x: number; y: number } | null = null;
    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      start = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null;
    };
    const onMove = (event: TouchEvent) => {
      const input = field.current;
      const touch = event.touches[0];
      if (!start || !touch || !input || document.activeElement !== input) return;
      const target = event.target;
      const sheet = input.closest('[role="dialog"]');
      // Dragging inside the field itself moves the caret or selects text.
      if (!(target instanceof Node) || !sheet?.contains(target) || input.parentElement?.contains(target)) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dy) < 6 || Math.abs(dy) < Math.abs(dx)) return;
      start = null;
      if (holdPage && event.cancelable) event.preventDefault();
      input.blur();
    };
    document.addEventListener('touchstart', onStart, { capture: true, passive: true });
    document.addEventListener('touchmove', onMove, { capture: true, passive: false });
    return () => {
      document.removeEventListener('touchstart', onStart, { capture: true });
      document.removeEventListener('touchmove', onMove, { capture: true });
    };
  }, [open]);

  const close = () => {
    setInput('');
    setOpen(false);
  };
  if (!open) return null;

  return (
    <Dialog open onOpenChange={next => !next && close()}>
      <DialogContent flush showCloseButton={false} className="search-sheet gap-0 overflow-hidden sm:max-w-lg sm:pointer-fine:top-[8dvh] sm:pointer-fine:max-h-[84dvh] sm:pointer-fine:translate-y-0"
        onOpenAutoFocus={event => {
          event.preventDefault();
          field.current?.focus({ preventScroll: true });
        }}
        onKeyDown={moveResultFocus}
        onCloseAutoFocus={event => {
          const target = opener.current;
          if (target?.isConnected && target.getClientRects().length) {
            event.preventDefault();
            target.focus({ preventScroll: true });
          }
        }}>
        <DialogHeader className="flex-row items-center gap-2 border-b px-4 pt-4 pb-3">
          <DialogTitle className="sr-only">{t('Search everything')}</DialogTitle>
          <DialogDescription className="sr-only">{t('Chats, people, posts and articles')}</DialogDescription>
          <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-transparent bg-muted px-3 focus-within:border-ring focus-within:bg-background">
            <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <input
              type="text"
              enterKeyHint="search"
              ref={field}
              dir="auto"
              maxLength={1000}
              value={input}
              onChange={event => setInput(event.target.value)}
              onKeyDown={event => {
                if (event.key !== 'Enter' || !query || privateKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                const place = PLACES.find(item => placeNames(item).includes(foldText(query)));
                navigate(linkPath ?? place?.to ?? postsPath(query));
                close();
              }}
              placeholder={t('Chats, people, posts and articles')}
              aria-label={t('Search everything')}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
            />
          </div>
          <DialogClose aria-label={t('Close')} className="relative grid size-9 shrink-0 place-items-center rounded-full bg-muted text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
            <X aria-hidden="true" className="size-4" />
          </DialogClose>
        </DialogHeader>
        <ScrollArea asChild className="flex-auto">
          <div className="overscroll-contain p-2 sm:max-h-[68dvh]">
            {privateKey ? (
              <p role="alert" className="px-3 py-2 text-sm text-destructive">{t('This is a private key (nsec). Never share it.')}</p>
            ) : linkPath ? <OpenLink path={linkPath} close={close} /> : (
              <>
                <Places needle={foldText(query)} close={close} />
                {query && <Results query={query} close={close} />}
              </>
            )}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
