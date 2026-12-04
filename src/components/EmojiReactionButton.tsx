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
  return (
    <button ref={readRef} type="button" aria-label={label} title={label} aria-pressed={selected} disabled={disabled} onClick={onClick}
      className="group inline-flex items-center gap-1 border-0 bg-transparent p-0 focus-visible:outline-none">
      <span aria-hidden="true" className={cn(
        'grid size-9 shrink-0 place-items-center rounded-full group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-ring motion-safe:transition-colors',
        context === 'post'
          ? (selected ? 'bg-primary/[0.07] group-enabled:group-hover:bg-primary/10' : 'bg-transparent group-enabled:group-hover:bg-foreground/5')
          : (selected ? 'bg-primary/20 group-enabled:group-hover:bg-primary/30' : 'bg-secondary/80 group-enabled:group-hover:bg-secondary'),
      )}>
        <span className="block max-w-7 truncate text-center text-xs leading-none [--custom-emoji-size:1.375rem] [--native-emoji-size:1.375rem] [&_.custom-emoji-image]:block [&_.native-emoji]:block [&>span]:block">
          <CustomEmojiText text={emoji} tags={tags} />
        </span>
      </span>
      {(count > 1 || context === 'post') && <span aria-hidden="true" className="text-xs font-medium text-muted-foreground tabular-nums">{count}</span>}
    </button>
  );
}
