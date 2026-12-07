import { ArrowLeft, ChevronDown, ChevronUp, X } from 'lucide-react';
import { type KeyboardEvent, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { JUMP_TO_MESSAGE_EVENT } from '@/lib/dm/conversation';
import type { Conversation } from '@/lib/dm/types';
import { searchMessages } from '@/lib/search';

import { t } from '@/lib/i18n';
function jump(id: string | undefined) {
  if (id) window.dispatchEvent(new CustomEvent(JUMP_TO_MESSAGE_EVENT, { detail: id }));
}

/**
 * Search inside one chat. Replaces the chat header while open.
 * Matches are newest first: "up" goes to older ones, like scrolling back.
 */
export function ChatSearchBar({ conversation, onClose }: { conversation: Conversation; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const matches = useMemo(() => searchMessages(conversation.messages, query), [conversation.messages, query]);
  const current = Math.min(index, Math.max(0, matches.length - 1));

  const change = (value: string) => {
    setQuery(value);
    setIndex(0);
    jump(searchMessages(conversation.messages, value)[0]?.id);
  };

  const go = (step: number) => {
    if (matches.length === 0) return;
    const next = (current + step + matches.length) % matches.length;
    setIndex(next);
    jump(matches[next].id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go(event.shiftKey ? -1 : 1);
    }
  };

  const status = !query.trim() ? '' : matches.length === 0 ? t('No results') : `${current + 1}/${matches.length}`;

  return (
    <header className="app-bar z-10 gap-1 border-b bg-background/85 px-2 backdrop-blur-md md:px-4">
      <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Close search')} onClick={onClose}>
        <ArrowLeft className="size-5" />
      </Button>
      <div className="relative min-w-0 flex-1">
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
          className="h-10 w-full rounded-full bg-muted pe-9 ps-4 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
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
      <span role="status" aria-live="polite" className="min-w-12 shrink-0 text-center text-sm text-muted-foreground tabular-nums">
        {status}
      </span>
      <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Older match')} disabled={matches.length < 2} onClick={() => go(1)}>
        <ChevronUp className="size-5" />
      </Button>
      <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Newer match')} disabled={matches.length < 2} onClick={() => go(-1)}>
        <ChevronDown className="size-5" />
      </Button>
    </header>
  );
}
