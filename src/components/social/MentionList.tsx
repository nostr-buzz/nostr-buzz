import { useEffect, useRef } from 'react';

import { ProfileAvatar, ProfileEmojiText } from '@/components/chat/UserAvatar';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { ContactProfile } from '@/hooks/useContactProfiles';
import { mentionHandle } from '@/hooks/useMentionSuggestions';
import { displayName } from '@/lib/format';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/**
 * People matching the `@query` being typed in a post, right under the text. It never takes
 * focus: the text keeps the caret (and a phone its keyboard) while one is picked.
 */
export function MentionList({ id, people, activeIndex, onPick }: {
  id: string;
  people: readonly ContactProfile[];
  activeIndex: number;
  onPick: (person: ContactProfile) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  // Arrow keys move through a list that may scroll: keep the active one in sight.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, people.length]);
  if (people.length === 0) return null;
  return (
    <ScrollArea asChild className="mt-1 w-full max-w-sm">
      <ul
        ref={list}
        id={id}
        role="listbox"
        aria-label={t('Mention someone')}
        className="max-h-[max(7rem,calc(var(--vv-height,100dvh)*0.3))] overscroll-contain rounded-2xl border bg-popover p-1 text-popover-foreground shadow-md"
      >
        {people.map((person, index) => (
          <li
            key={person.pubkey}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === activeIndex}
            // mousedown, not click: the text must keep focus (and the keyboard stay open).
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(person);
            }}
            className={cn(
              'flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5',
              index === activeIndex ? 'bg-accent' : 'hover:bg-accent/60',
            )}
          >
            <ProfileAvatar pubkey={person.pubkey} metadata={person.metadata} emojiTags={person.emojiTags} className="size-9 shrink-0" />
            <span className="min-w-0 flex-1">
              <span dir="auto" className="block truncate text-sm font-bold">
                <ProfileEmojiText text={displayName(person.pubkey, person.metadata)} tags={person.emojiTags} />
              </span>
              <span dir="ltr" className="block truncate text-start text-xs text-muted-foreground">{mentionHandle(person)}</span>
            </span>
          </li>
        ))}
      </ul>
    </ScrollArea>
  );
}
