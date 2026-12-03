import { AuthorName, ProfileEmojiText, UserAvatar } from '@/components/chat/UserAvatar';
import { splitMentions } from '@/lib/mentions';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
/** One-line preview text with `nostr:npub…` references shown as @names. */
export function PreviewText({ text, tags }: { text: string; tags?: string[][] }) {
  return (
    <>
      {splitMentions(text).map((part, index) =>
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

/** Members matching the `@query` being typed. Picking one keeps focus in the composer. */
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
  if (pubkeys.length === 0) return null;
  return (
    <ul id={id} role="listbox" aria-label={t('Mention someone')} className="mb-2 overflow-hidden rounded-2xl border bg-popover p-1 shadow-md">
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
  );
}
