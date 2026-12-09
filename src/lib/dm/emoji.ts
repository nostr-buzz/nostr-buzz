import { type CustomEmoji, customEmojiTextParts, emojiTagsForText, readCustomEmoji } from '@/lib/customEmoji';
import { tokenizeEmojiMessage } from '@/lib/messageParts';
import { PROOF_TAG } from '@/lib/supporterBadge';

import { RAIN_TAG } from './conversation';

import type { ChatMessage, ReactionGroup } from './types';

export function messageEmojiTags(content: string, emojis: readonly CustomEmoji[]) {
  if (!emojis.length || !content.includes(':')) return [];
  const prose = tokenizeEmojiMessage(content).filter(part => part.type === 'text').map(part => part.value);
  return emojiTagsForText(prose.join('\n'), emojis);
}

/** Previously seen legacy messages only need resolving again when this account's pack changes. */
export function legacyEmojiResolver(pack: readonly CustomEmoji[]) {
  const resolved = new WeakMap<ChatMessage, ChatMessage>();
  return (message: ChatMessage) => {
    if (message.protocol !== 'nip04' || !message.content.includes(':')) return message;
    const cached = resolved.get(message);
    if (cached) return cached;
    const tags = message.tags.some(([name]) => name === 'emoji') ? [] : messageEmojiTags(message.content, pack);
    const display = tags.length ? { ...message, tags: [...message.tags, ...tags] } : message;
    resolved.set(message, display);
    return display;
  };
}

/** Basic DMs carry a single encrypted string. Markdown images also work in other clients. */
export function encodeBasicEmoji(content: string, tags: string[][]): string {
  if (!tags.length) return content;
  return tokenizeEmojiMessage(content).map(part => {
    if (part.type !== 'text') return part.value;
    return customEmojiTextParts(part.value, tags).map((item, index, parts) => {
      if (typeof item === 'string') return item;
      const token = `:${item.shortcode}:`;
      const before = parts[index - 1];
      const after = parts[index + 1];
      if (typeof before === 'string' && before.endsWith('![') && typeof after === 'string' && after.startsWith('](')) return token;
      const destination = /[()]/.test(item.url) ? `<${item.url}>` : item.url;
      return `![${token}](${destination})`;
    }).join('');
  }).join('');
}

/** Recognize just a Markdown image with a shortcode alt and a validated emoji URL. */
export function decodeBasicEmoji(plaintext: string, outerTags: string[][]) {
  const tags = outerTags.filter(([name]) => name === 'p' || name === 'e' || name === 't' || name === 'emoji' || name === PROOF_TAG || name === RAIN_TAG);
  if (!plaintext.includes('![:')) return { content: plaintext, tags };
  const definitions = new Map(readCustomEmoji(tags).map(item => [item.shortcode, item]));
  const replaceImages = (text: string) => text.replace(/!\[:([\w-]+):\]\((?:<(https:\/\/[^<>\s]+)>|(https:\/\/[^()<>\s]+))\)/g,
    (literal: string, code: string, bracketed: string | undefined, bare: string | undefined) => {
      const [emoji] = readCustomEmoji([['emoji', code, bracketed ?? bare ?? '']]);
      if (!emoji) return literal;
      const existing = definitions.get(code);
      if (existing && existing.url !== emoji.url) return literal;
      if (!existing) {
        definitions.set(code, emoji);
        tags.push(['emoji', code, emoji.url]);
      }
      return `:${code}:`;
    });
  if (!plaintext.includes('`') && !plaintext.includes('~~~')) return { content: replaceImages(plaintext), tags };
  const chunks: string[] = [];
  let prose = '';
  for (const part of tokenizeEmojiMessage(plaintext)) {
    if (part.type === 'code') {
      chunks.push(replaceImages(prose), part.value);
      prose = '';
    } else {
      prose += part.value;
    }
  }
  chunks.push(replaceImages(prose));
  return { content: chunks.join(''), tags };
}

export function readReaction(content: string, tags: string[][]): Pick<ReactionGroup, 'key' | 'emoji' | 'custom'> | undefined {
  const value = content.trim();
  if (value === '-' || value.length > 128 || /\s/u.test(value)) return undefined;
  const emoji = !value || value === '+' ? '👍' : value;
  const custom = emoji.startsWith(':') ? readCustomEmoji(tags).find(item => `:${item.shortcode}:` === emoji) : undefined;
  return { key: JSON.stringify([emoji, custom?.url]), emoji, custom };
}
