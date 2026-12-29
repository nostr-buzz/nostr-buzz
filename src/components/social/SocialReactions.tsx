import type { NostrEvent } from '@nostrify/nostrify';
import { SlidersHorizontal, SmilePlus } from 'lucide-react';
import { type ComponentProps, useMemo, useRef, useState } from 'react';

import { EmojiReactionButton } from '@/components/EmojiReactionButton';
import { CustomEmojiText } from '@/components/CustomEmoji';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { LikeButton } from '@/components/social/LikeButton';
import { QuickReactionsDialog } from '@/components/social/QuickReactionsDialog';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { useQuickReactions } from '@/hooks/useQuickReactions';
import { useToast } from '@/hooks/useToast';
import { emojiTagsForText } from '@/lib/customEmoji';
import { readReaction } from '@/lib/dm/emoji';

import { t, tf } from '@/lib/i18n';
import { MAX_QUICK, reactionKey } from '@/lib/social/quickReactions';
interface Props {
  events: NostrEvent[];
  viewer?: string;
  targetAuthor: string;
  onSend: (token: string, tags: string[][]) => Promise<unknown>;
  onRemove: (events: NostrEvent[]) => Promise<unknown>;
}

interface ReactionGroup { token: string; tags: string[][]; authors: Set<string>; mine: NostrEvent[]; incoming: string[] }

function groupReactions(events: NostrEvent[], viewer?: string) {
  const grouped = new Map<string, ReactionGroup>();
  for (const event of events) {
    const reaction = readReaction(event.content, event.tags);
    if (!reaction) continue;
    const { key, emoji: token, custom } = reaction;
    const group: ReactionGroup = grouped.get(key) ?? {
      token, tags: custom ? emojiTagsForText(token, [custom]) : [], authors: new Set(), mine: [], incoming: [],
    };
    group.authors.add(event.pubkey);
    if (event.pubkey === viewer) group.mine.push(event);
    else group.incoming.push(event.id);
    grouped.set(key, group);
  }
  return grouped;
}

function useReactionToggle({ events, viewer, onSend, onRemove }: Omit<Props, 'targetAuthor'>) {
  const groups = useMemo(() => groupReactions(events, viewer), [events, viewer]);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const { toast } = useToast();
  async function toggle(token: string, tags: string[][]) {
    if (lock.current || !viewer) return;
    const mine = groups.get(JSON.stringify([token, tags[0]?.[2]]))?.mine;
    lock.current = true;
    setBusy(true);
    try {
      if (mine?.length) await onRemove(mine);
      else await onSend(token, tags);
    } catch (error) {
      toast({ title: t('Could not update reaction'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally { lock.current = false; setBusy(false); }
  }
  return { groups, busy, toggle };
}

/** The emoji button of a post's action bar. Without an account it asks to join instead. */
export function AddReactionButton({ className, onNeedLogin, ...props }: Omit<Props, 'targetAuthor'> & { className?: string; onNeedLogin: () => void }) {
  const { busy, toggle } = useReactionToggle(props);
  const button = (
    <button type="button" disabled={busy} aria-label={t('Add emoji reaction')} title={t('Add emoji reaction')} className={className}
      onClick={props.viewer ? undefined : onNeedLogin}>
      <SmilePlus className="size-[18px]" />
    </button>
  );
  if (!props.viewer) return button;
  return <EmojiPicker sheetOnMobile onSelect={(token, emoji) => void toggle(token, emojiTagsForText(token, emoji ? [emoji] : []))}>{button}</EmojiPicker>;
}

const HOLD_MS = 420;

/** The heart of a post. Held down, or with the right button, it offers the account's quick reactions. */
export function LikeWithReactions({ events, viewer, onSend, onRemove, onClick, ...like }: Omit<Props, 'targetAuthor'> & ComponentProps<typeof LikeButton>) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const held = useRef(false);
  const timer = useRef<number>(undefined);
  const release = () => window.clearTimeout(timer.current);
  if (!viewer) return <LikeButton {...like} onClick={onClick} />;
  const show = () => { held.current = true; setOpen(true); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <LikeButton {...like} style={{ WebkitTouchCallout: 'none', touchAction: 'manipulation' }} aria-haspopup="dialog"
          onPointerDown={(event) => {
            held.current = false;
            release();
            if (event.pointerType !== 'mouse') timer.current = window.setTimeout(show, HOLD_MS);
          }}
          onPointerUp={release} onPointerCancel={release} onPointerLeave={release}
          onContextMenu={(event) => { event.preventDefault(); release(); show(); }}
          onClick={(event) => {
            // Letting go after holding is not a like.
            if (held.current) { held.current = false; return; }
            onClick?.(event);
          }} />
      </PopoverAnchor>
      <PopoverContent side="top" align="center" aria-label={t('Quick reactions')} className="w-auto rounded-full p-1">
        <QuickRow events={events} viewer={viewer} onSend={onSend} onRemove={onRemove} onDone={() => setOpen(false)} onEdit={() => { setOpen(false); setEditing(true); }} />
      </PopoverContent>
      {editing && <QuickReactionsDialog onClose={() => setEditing(false)} />}
    </Popover>
  );
}

function QuickRow({ onDone, onEdit, ...props }: Omit<Props, 'targetAuthor'> & { onDone: () => void; onEdit: () => void }) {
  const { reactions } = useQuickReactions();
  const { groups, busy, toggle } = useReactionToggle(props);
  const button = 'grid size-10 place-items-center rounded-full text-2xl leading-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60 motion-safe:transition-transform motion-safe:hover:scale-110 [--custom-emoji-size:1.5rem] [--native-emoji-size:1.5rem]';
  return (
    <div className="flex items-center">
      {reactions.slice(0, MAX_QUICK).map((reaction) => {
        const tags = emojiTagsForText(reaction.emoji, reaction.custom ? [reaction.custom] : []);
        const mine = !!groups.get(JSON.stringify([reaction.emoji, reaction.custom?.url]))?.mine.length;
        return (
          <button key={reactionKey(reaction)} type="button" disabled={busy} aria-pressed={mine} aria-label={tf('React with {emoji}', { emoji: reaction.emoji })}
            className={`${button} ${mine ? 'bg-primary/20' : ''}`} onClick={() => { void toggle(reaction.emoji, tags); onDone(); }}>
            <CustomEmojiText text={reaction.emoji} tags={tags} />
          </button>
        );
      })}
      <button type="button" aria-label={t('Change quick reactions')} title={t('Change quick reactions')} className={button} onClick={onEdit}><SlidersHorizontal aria-hidden="true" className="size-4 text-muted-foreground" /></button>
    </div>
  );
}

/** The emoji reactions under a post, shown only when there are some. */
export function SocialReactions({ events, viewer, targetAuthor, onSend, onRemove }: Props) {
  const { groups, busy, toggle } = useReactionToggle({ events, viewer, onSend, onRemove });
  const [expanded, setExpanded] = useState(false);
  if (!groups.size) return null;
  return <div role="group" aria-label={t('Emoji reactions')} className="mt-2 flex flex-wrap items-center gap-1.5">
    {[...groups.entries()].slice(0, expanded ? undefined : 6).map(([key, group]) => (
      <EmojiReactionButton key={key} emoji={group.token} tags={group.tags} count={group.authors.size}
        selected={group.mine.length > 0} context="post" readOwner={viewer === targetAuthor ? viewer : undefined} readIds={group.incoming}
        disabled={!viewer || busy || (group.token.startsWith(':') && !group.tags.length && !group.mine.length)}
        onClick={() => void toggle(group.token, group.tags)} />
    ))}
    {groups.size > 6 && <Button type="button" variant="ghost" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? t('Fewer reactions') : t('More reactions')}</Button>}
  </div>;
}
