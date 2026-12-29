import type { CustomEmoji } from '@/lib/customEmoji';
import { readCustomEmoji } from '@/lib/customEmoji';

/** The reactions an account wants offered first, in order (kind 10077). */
export const QUICK_REACTIONS = 10077;
/** How many fit in one row on a phone. */
export const MAX_QUICK = 7;

export interface QuickReaction { emoji: string; custom?: CustomEmoji }

export const USUAL_REACTIONS: readonly QuickReaction[] = ['👍', '❤️', '😂', '🔥', '😮', '😢', '🐝'].map((emoji) => ({ emoji }));

export const reactionKey = ({ emoji, custom }: QuickReaction): string => `${emoji} ${custom?.url ?? ''}`;

export function readQuickReactions(tags: readonly string[][]): QuickReaction[] {
  const found = new Map<string, QuickReaction>();
  for (const [name, content, url, address] of tags) {
    const emoji = content?.trim();
    if (name !== 'reaction' || !emoji || emoji.length > 64 || /\s/u.test(emoji) || emoji === '-') continue;
    let reaction: QuickReaction = { emoji: emoji === '+' ? '👍' : emoji };
    if (emoji.startsWith(':')) {
      // An image needs its address; without one there is nothing to show or send.
      const [custom] = readCustomEmoji([['emoji', emoji.slice(1, -1), url ?? '', ...(address ? [address] : [])]]);
      if (!custom || emoji !== `:${custom.shortcode}:`) continue;
      reaction = { emoji, custom };
    }
    found.set(reactionKey(reaction), found.get(reactionKey(reaction)) ?? reaction);
  }
  return [...found.values()];
}

export function quickReactionTags(before: readonly string[][], reactions: readonly QuickReaction[]): string[][] {
  return [
    ...before.filter(([name]) => !['reaction', 'alt', 'client'].includes(name)),
    ...reactions.map(({ emoji, custom }) => ['reaction', emoji, ...(custom ? [custom.url, ...(custom.address ? [custom.address] : [])] : [])]),
    ['alt', 'Quick reactions: the emoji reactions this user wants offered first'],
  ];
}
