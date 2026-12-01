import type { NostrEvent } from '@nostrify/nostrify';
import { SmilePlus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { CustomEmojiText } from '@/components/CustomEmoji';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/useToast';
import { emojiTagsForText } from '@/lib/customEmoji';
import { readReaction } from '@/lib/dm/emoji';
import { cn } from '@/lib/utils';

interface Props {
  events: NostrEvent[];
  viewer?: string;
  onSend: (token: string, tags: string[][]) => Promise<unknown>;
  onRemove: (events: NostrEvent[]) => Promise<unknown>;
}

interface ReactionGroup { token: string; tags: string[][]; authors: Set<string>; mine: NostrEvent[] }

function groupReactions(events: NostrEvent[], viewer?: string) {
  const grouped = new Map<string, ReactionGroup>();
  for (const event of events) {
    const reaction = readReaction(event.content, event.tags);
    if (!reaction) continue;
    const { key, emoji: token, custom } = reaction;
    const group: ReactionGroup = grouped.get(key) ?? {
      token, tags: custom ? emojiTagsForText(token, [custom]) : [], authors: new Set(), mine: [],
    };
    group.authors.add(event.pubkey);
    if (event.pubkey === viewer) group.mine.push(event);
    grouped.set(key, group);
  }
  return grouped;
}

export function SocialReactions({ events, viewer, onSend, onRemove }: Props) {
  const groups = useMemo(() => groupReactions(events, viewer), [events, viewer]);
  const [expanded, setExpanded] = useState(false);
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
      toast({ title: 'Could not update reaction', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally { lock.current = false; setBusy(false); }
  }
  if (!viewer && !groups.size) return null;
  return <div role="group" aria-label="Emoji reactions" className="flex flex-wrap items-center gap-1">
    {viewer && <EmojiPicker onSelect={(token, emoji) => void toggle(token, emojiTagsForText(token, emoji ? [emoji] : []))}>
      <Button type="button" variant="ghost" size="icon-sm" disabled={busy} aria-label="Add emoji reaction" title="Add emoji reaction"><SmilePlus /></Button>
    </EmojiPicker>}
    {[...groups.entries()].slice(0, expanded ? undefined : 6).map(([key, group]) => (
      <button type="button" key={key} aria-pressed={!!group.mine.length} aria-label={`${group.token} reaction (${group.authors.size})`}
        disabled={!viewer || busy || (group.token.startsWith(':') && !group.tags.length && !group.mine.length)}
        className={cn('inline-flex min-h-9 items-center gap-1 rounded-full border px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring', group.mine.length > 0 && 'border-primary bg-accent')}
        onClick={() => void toggle(group.token, group.tags)}>
        <CustomEmojiText text={group.token} tags={group.tags} /> {group.authors.size}
      </button>
    ))}
    {groups.size > 6 && <Button type="button" variant="ghost" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Fewer reactions' : 'More reactions'}</Button>}
  </div>;
}
