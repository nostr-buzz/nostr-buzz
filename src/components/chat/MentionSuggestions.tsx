import { ScrollArea } from '@/components/ui/scroll-area';
import { useEffect, useRef } from 'react';

import { AuthorName, ProfileEmojiText, UserAvatar } from '@/components/chat/UserAvatar';
import { splitMentions } from '@/lib/mentions';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
/** One-line preview text with `nostr:npub…` references shown as @names. */
/** What a chat row says in place of a photo, a file or a call. Only these are translated: the rest is what someone wrote. */
const KINDS = new Set(['👋 Invite accepted', '🔑 Recovery friend', '🔑 Recovery alert', '📷 Photo', '📷 View once photo', '🎬 View once video', '🎤 View once voice message', '🎞️ GIF', '📹 Video message', '🎬 Video', '🎵 Audio', '📎 File', '📹 Video call', '📞 Voice call', '📨 Group invite', '📍 Location', '📍 Live location', 'Payment request', 'Payment update', 'Shared post', 'Shared article', 'Shared listing']);

export function PreviewText({ text, tags }: { text: string; tags?: string[][] }) {
  return (
    <>
      {splitMentions(KINDS.has(text) ? t(text) : text).map((part, index) =>
        typeof part === 'string' ? (
          <ProfileEmojiText key={index} text={part} tags={tags} />
        ) : (
          <span key={index} className="font-medium text-amber-700 dark:text-amber-400">
            @<AuthorName pubkey={part.pubkey} />
          </span>
        ),
      )}
    </>
  );
}

/**
 * Members matching the `@query` being typed. Picking one keeps focus in the composer. It floats
 * above the composer (which must be `relative`), so the field never moves under the keyboard.
 */
export function MentionSuggestions({
  id,
  pubkeys,
  activeIndex,
  onPick,
}: {
  id: string;
  pubkeys: string[];
  activeIndex: number;
  onPick: (pubkey: string) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  // Arrow keys move through a list that may scroll: keep the active one in sight.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, pubkeys.length]);
  if (pubkeys.length === 0) return null;
  return (
    <ScrollArea asChild className="absolute inset-x-0 bottom-full z-20 mb-2">
      <ul
        ref={list}
        id={id}
        role="listbox"
        aria-label={t('Mention someone')}
        className="max-h-[calc(var(--vv-height,100dvh)*0.4)] overscroll-contain rounded-2xl border bg-popover p-1 shadow-md"
      >
        {pubkeys.map((pubkey, index) => (
          <li
            key={pubkey}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === activeIndex}
            // mousedown, not click: the textarea must keep focus (and the keyboard stay open).
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(pubkey);
            }}
            className={cn(
              'flex cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5 text-sm',
              index === activeIndex ? 'bg-accent' : 'hover:bg-accent/60',
            )}
          >
            <UserAvatar pubkey={pubkey} className="size-8" />
            <AuthorName pubkey={pubkey} className="min-w-0 flex-1 truncate font-medium" />
          </li>
        ))}
      </ul>
    </ScrollArea>
  );
}
