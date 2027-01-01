import { customEmojiTextParts } from '@/lib/customEmoji';

// Keep modifiers, joined figures, keycaps and flags together when sizing a glyph.
const unicodeEmoji = /[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji}\uFE0F|(?![©®™])[\p{Extended_Pictographic}\p{Emoji_Presentation}])(?!\uFE0E)\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*(?:[\u{E0020}-\u{E007E}]+\u{E007F})?/gu;

export function unicodeEmojiMatches(text: string) {
  return text.matchAll(unicodeEmoji);
}

/** One custom emoji and nothing else: a sticker, drawn larger than a standalone emoji. */
export function isSticker(text: string, tags: string[][]): boolean {
  const parts = customEmojiTextParts(text, tags);
  return parts.filter(part => typeof part !== 'string').length === 1 && parts.every(part => typeof part !== 'string' || !part.trim());
}

/** One standard emoji and nothing else, drawn larger than two or three. */
export function isSingleEmoji(text: string): boolean {
  const [first, second] = unicodeEmojiMatches(text);
  return !!first && !second && first[0] === text.trim();
}

/** One to three emoji get the standalone chat treatment, including signed custom emoji. */
export function isEmojiOnly(text: string, tags: string[][]): boolean {
  let count = 0;
  for (const part of customEmojiTextParts(text, tags)) {
    if (typeof part !== 'string') {
      if (++count > 3) return false;
      continue;
    }
    let end = 0;
    for (const match of unicodeEmojiMatches(part)) {
      if (part.slice(end, match.index).trim() || ++count > 3) return false;
      end = match.index + match[0].length;
    }
    if (part.slice(end).trim()) return false;
  }
  return count > 0;
}
