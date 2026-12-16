import { ScrollArea } from '@/components/ui/scroll-area';
import { ArrowLeft, ChevronDown, ChevronUp, List, Search, X } from 'lucide-react';
import { type KeyboardEvent, type RefObject, useEffect, useMemo, useRef, useState } from 'react';

import { PreviewText } from '@/components/chat/MentionSuggestions';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { RelativeTime } from '@/components/RelativeTime';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { JUMP_TO_MESSAGE_EVENT, messagePreview } from '@/lib/dm/conversation';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { findMatch, findMatches, foldText, searchableText, searchMessages, snippet } from '@/lib/search';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';

/** Most results listed at once; the arrows still reach every match. */
const MAX_LISTED = 200;
/** Names of the text highlights styled in index.css. */
const ALL_MATCHES = 'chat-search';
const CURRENT_MATCH = 'chat-search-current';
const RESULTS_ID = 'chat-search-results';

function jump(id: string | undefined) {
  if (id) window.dispatchEvent(new CustomEvent(JUMP_TO_MESSAGE_EVENT, { detail: id }));
}

/**
 * Marks the words found inside the messages on screen, the current one stronger. Uses the CSS
 * Custom Highlight API, so message markup is never touched; browsers without it only flash the
 * bubble, as before.
 */
function useMarkMatches(anchor: RefObject<HTMLElement | null>, matches: ChatMessage[], needle: string, currentId: string | undefined) {
  useEffect(() => {
    const registry = typeof CSS !== 'undefined' ? CSS.highlights : undefined;
    const log = anchor.current?.parentElement?.querySelector<HTMLElement>('[role="log"]');
    if (!registry || typeof Highlight === 'undefined' || !log || !needle || matches.length === 0) return;
    let frame = 0;
    const paint = () => {
      frame = 0;
      const others: Range[] = [];
      const current: Range[] = [];
      for (const message of matches) {
        const text = document.getElementById(`msg-${message.id}`)?.querySelector('[data-message-text]');
        if (!text) continue;
        const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const { start, end } of findMatches(node.nodeValue ?? '', needle)) {
            const range = new Range();
            range.setStart(node, start);
            range.setEnd(node, end);
            (message.id === currentId ? current : others).push(range);
          }
        }
      }
      registry.set(ALL_MATCHES, new Highlight(...others));
      registry.set(CURRENT_MATCH, new Highlight(...current));
    };
    paint();
    // Messages that scroll in or load later are marked too.
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(paint);
    });
    observer.observe(log, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      registry.delete(ALL_MATCHES);
      registry.delete(CURRENT_MATCH);
    };
  }, [anchor, matches, needle, currentId]);
}

/**
 * Search inside one chat. Replaces the chat header while open.
 * Matches are newest first: "up" goes to older ones, like scrolling back.
 */
export function ChatSearchBar({ conversation, onClose }: { conversation: Conversation; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [listOpen, setListOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const needle = foldText(query.trim());
  const matches = useMemo(() => searchMessages(conversation.messages, query), [conversation.messages, query]);
  const current = Math.min(index, Math.max(0, matches.length - 1));
  useMarkMatches(header, matches, needle, matches[current]?.id);

  const change = (value: string) => {
    setQuery(value);
    setIndex(0);
    if (!value.trim()) setListOpen(false);
    if (!listOpen) jump(searchMessages(conversation.messages, value)[0]?.id);
  };

  const go = (step: number) => {
    if (matches.length === 0) return;
    const next = (current + step + matches.length) % matches.length;
    setIndex(next);
    jump(matches[next].id);
  };

  const pick = (at: number) => {
    setIndex(at);
    setListOpen(false);
    jump(matches[at]?.id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (listOpen) setListOpen(false);
      else onClose();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (listOpen) pick(current);
      else go(event.shiftKey ? -1 : 1);
    }
  };

  const status = !query.trim() ? '' : matches.length === 0 ? t('No results') : `${current + 1}/${matches.length}`;
  const showList = listOpen && matches.length > 0;

  return (
    <>
      <header ref={header} className="app-bar z-30 gap-1 border-b bg-background/85 px-2 backdrop-blur-md md:px-4">
        <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Close search')} onClick={onClose}>
          <ArrowLeft className="size-5" />
        </Button>
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            // The bar opens because the user asked to search: focus it right away.
            autoFocus
            value={query}
            onChange={(event) => change(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t('Search this chat')}
            aria-label={t('Search this chat')}
            enterKeyHint="search"
            dir="auto"
            // Both sides padded: typed text can run either way, whatever the page direction.
            className="h-10 w-full rounded-full bg-muted px-9 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
          />
          {query && (
            <button
              type="button"
              onClick={() => change('')}
              aria-label={t('Clear search')}
              className="absolute top-1/2 end-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-accent pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
        {/* Empty, it takes no room: on a narrow phone the field needs every pixel. */}
        <span role="status" aria-live="polite" className="min-w-12 shrink-0 text-center text-sm text-muted-foreground tabular-nums empty:min-w-0">
          {status}
        </span>
        {/* The result controls show once there are results, so the field keeps its width while typing. */}
        {matches.length > 0 && <Button
          variant="ghost"
          size="icon"
          className={cn('shrink-0 rounded-full', showList && 'bg-accent text-accent-foreground')}
          aria-label={t('All results')}
          aria-pressed={showList}
          aria-controls={showList ? RESULTS_ID : undefined}
          onClick={() => setListOpen((open) => !open)}
        >
          <List className="size-5" />
        </Button>}
        {!showList && matches.length > 1 && (
          <>
            <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Older match')} onClick={() => go(1)}>
              <ChevronUp className="size-5" />
            </Button>
            <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Newer match')} onClick={() => go(-1)}>
              <ChevronDown className="size-5" />
            </Button>
          </>
        )}
      </header>
      {showList && <SearchResultsList matches={matches} needle={needle} current={current} onPick={pick} />}
    </>
  );
}

/** Every match in the chat, newest first; picking one closes the list and scrolls to it. */
function SearchResultsList({ matches, needle, current, onPick }: {
  matches: ChatMessage[];
  needle: string;
  current: number;
  onPick: (index: number) => void;
}) {
  const { user } = useCurrentUser();
  return (
    <div
      id={RESULTS_ID}
      className="absolute inset-x-0 bottom-0 top-[calc(3.5rem+env(safe-area-inset-top,0px))] z-20 flex flex-col bg-background/95 backdrop-blur-md motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-2"
    >
      <ScrollArea asChild className="mx-auto min-h-0 w-full max-w-4xl flex-1">
        <ul aria-label={t('All results')} className="space-y-0.5 overscroll-contain p-2">
          {matches.slice(0, MAX_LISTED).map((message, at) => {
            const text = searchableText(message) ?? '';
            const match = findMatch(text, needle);
            const piece = match ? snippet(text, match) : undefined;
            return (
              <li key={message.id}>
                <button
                  type="button"
                  onClick={() => onPick(at)}
                  aria-current={at === current || undefined}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-start transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    at === current && 'bg-accent/60',
                  )}
                >
                  <UserAvatar pubkey={message.pubkey} className="size-10 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate font-semibold">
                        {message.pubkey === user?.pubkey ? t('You') : <AuthorName pubkey={message.pubkey} />}
                      </span>
                      <RelativeTime seconds={message.created_at} compact interactive={false} className="shrink-0 text-xs text-muted-foreground" />
                    </span>
                    <span dir="auto" className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">
                      {piece ? (
                        <>
                          <PreviewText text={piece.before} tags={message.tags} />
                          <mark className="rounded bg-amber-200 px-0.5 text-foreground dark:bg-amber-400/40">{piece.match}</mark>
                          <PreviewText text={piece.after} tags={message.tags} />
                        </>
                      ) : (
                        <PreviewText text={messagePreview(message)} tags={message.tags} />
                      )}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </ScrollArea>
    </div>
  );
}
