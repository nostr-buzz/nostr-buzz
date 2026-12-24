import { tf } from '@/lib/i18n';
import { CustomEmojiText } from '@/components/CustomEmoji';
import { useVisibleReactionReads } from '@/hooks/useVisibleReactionReads';
import { cn } from '@/lib/utils';

interface Props {
  emoji: string;
  tags?: string[][];
  count: number;
  selected: boolean;
  context?: 'chat' | 'post';
  readOwner?: string;
  readIds?: readonly string[];
  disabled: boolean;
  onClick: () => void;
}

export function EmojiReactionButton({ emoji, tags, count, selected, context = 'chat', readOwner, readIds, disabled, onClick }: Props) {
  const label = tf('{emoji} reaction ({n})', { emoji, n: count });
  const readRef = useVisibleReactionReads<HTMLButtonElement>(readOwner, readIds);
  if (context === 'post') {
    // Under a post: a quiet pill with the emoji and how many sent it, highlighted when it's yours.
    return (
      <button ref={readRef} type="button" aria-label={label} title={label} aria-pressed={selected} disabled={disabled} onClick={onClick}
        className={cn(
          'relative inline-flex h-8 items-center gap-1.5 rounded-full border ps-2 pe-2.5 text-xs font-semibold tabular-nums motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1.5 pointer-coarse:after:inset-x-0',
          selected
            ? 'border-primary/50 bg-primary/10 text-amber-700 enabled:hover:bg-primary/15 dark:text-amber-300'
            : 'border-border bg-muted/40 text-muted-foreground enabled:hover:border-foreground/20 enabled:hover:bg-muted',
        )}>
        <span aria-hidden="true" key={selected ? 'mine' : 'theirs'} className="pop-in block max-w-6 truncate leading-none [--custom-emoji-size:1.125rem] [--native-emoji-size:1.125rem] [&_.custom-emoji-image]:block [&_.native-emoji]:block [&>span]:block">
          <CustomEmojiText text={emoji} tags={tags} />
        </span>
        <span aria-hidden="true">{count}</span>
      </button>
    );
  }
  return (
    <button ref={readRef} type="button" aria-label={label} title={label} aria-pressed={selected} disabled={disabled} onClick={onClick}
      className="group inline-flex items-center gap-1 border-0 bg-transparent p-0 focus-visible:outline-none">
      {/* Pops when it arrives, and again when the viewer adds or takes back their own. */}
      <span aria-hidden="true" key={selected ? 'mine' : 'theirs'} className={cn(
        'pop-in grid size-9 shrink-0 place-items-center rounded-full group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-ring motion-safe:transition-colors',
        selected ? 'bg-primary/20 group-enabled:group-hover:bg-primary/30' : 'bg-secondary/80 group-enabled:group-hover:bg-secondary',
      )}>
        <span className="block max-w-7 truncate text-center text-xs leading-none [--custom-emoji-size:1.375rem] [--native-emoji-size:1.375rem] [&_.custom-emoji-image]:block [&_.native-emoji]:block [&>span]:block">
          <CustomEmojiText text={emoji} tags={tags} />
        </span>
      </span>
      {count > 1 && <span aria-hidden="true" className="text-xs font-medium text-muted-foreground tabular-nums">{count}</span>}
    </button>
  );
}
