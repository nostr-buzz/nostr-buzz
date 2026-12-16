import { SwitchIndicator } from '@/components/ui/switch';
import { Check, ChartBar } from 'lucide-react';
import { useState } from 'react';

import { useDM } from '@/hooks/useDM';
import { type ChatPoll, isPollKey, POLL_KEYS, pollResults } from '@/lib/dm/chatPoll';
import type { ChatMessage, ReactionGroup } from '@/lib/dm/types';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** A poll in a chat: tap an answer to vote, tap it again to take the vote back. */
export function ChatPollCard({ message, poll, reactions, canVote }: {
  message: ChatMessage;
  poll: ChatPoll;
  reactions: readonly ReactionGroup[] | undefined;
  canVote: boolean;
}) {
  const { toggleReaction } = useDM();
  const [busy, setBusy] = useState(false);
  const { counts, mine, voters } = pollResults(reactions, poll);
  const top = Math.max(1, ...counts);

  const vote = async (index: number) => {
    if (busy || !canVote) return;
    const key = POLL_KEYS[index];
    setBusy(true);
    try {
      if (mine.includes(index)) {
        await toggleReaction(message, key);
      } else {
        // One answer: the earlier pick goes first.
        if (!poll.multi) {
          for (const group of reactions ?? []) {
            if (group.mine && isPollKey(group.emoji)) await toggleReaction(message, group.emoji);
          }
        }
        await toggleReaction(message, key);
      }
    } catch {
      // The reaction stays as it was; the counts show what was sent.
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-w-[min(15rem,64vw)] gap-2 py-1">
      <div className="flex items-center gap-2 text-xs font-semibold"><ChartBar className="size-4" aria-hidden="true" />{t('Poll')}</div>
      <p dir="auto" className="text-base font-semibold wrap-anywhere">{poll.question}</p>
      <div role="group" aria-label={poll.question} className="grid gap-1.5">
        {poll.options.map((option, index) => {
          const count = counts[index] ?? 0;
          const chosen = mine.includes(index);
          const share = voters ? Math.round((count / voters) * 100) : 0;
          return (
            <button
              key={index}
              type="button"
              role={poll.multi ? 'switch' : undefined}
              aria-checked={poll.multi ? chosen : undefined}
              aria-pressed={poll.multi ? undefined : chosen}
              disabled={!canVote || busy}
              onClick={() => void vote(index)}
              className={cn(
                'relative isolate flex min-h-11 items-center gap-2 overflow-hidden rounded-xl border border-current/20 px-3 py-2 text-start text-sm outline-none',
                'focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default enabled:hover:border-current/40',
                chosen && 'border-current/60 font-semibold',
              )}
            >
              <span aria-hidden="true" className="absolute inset-y-0 start-0 -z-10 bg-current/10 motion-safe:transition-[width]"
                style={{ width: `${voters ? Math.round((count / top) * 100) : 0}%` }} />
              {poll.multi ? <SwitchIndicator checked={chosen} /> : <span className={cn('grid size-5 shrink-0 place-items-center rounded-full border border-current/40', chosen && 'bg-current')}>
                {chosen && <Check className="size-3.5 text-background" aria-hidden="true" />}
              </span>}
              <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{option}</span>
              {voters > 0 && <span className="shrink-0 text-xs tabular-nums opacity-80">{share}%</span>}
            </button>
          );
        })}
      </div>
      <p className="text-xs opacity-80">
        {voters === 1 ? t('1 vote') : tf('{n} votes', { n: voters })} · {poll.multi ? t('Choose any') : t('Choose one')}
      </p>
    </div>
  );
}
