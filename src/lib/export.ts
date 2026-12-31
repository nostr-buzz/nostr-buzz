import { nip19 } from 'nostr-tools';

import { messagePreview } from '@/lib/dm/conversation';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { isViewOnce, withoutFile } from '@/lib/dm/viewOnce';
import { readableMentions } from '@/lib/mentions';
import { searchableText } from '@/lib/search';

/** Exports of decrypted chats, saved on the user's own device. */
type NameOf = (pubkey: string) => string;

const pad = (value: number) => String(value).padStart(2, '0');

function day(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function stamp(seconds: number): string {
  const date = new Date(seconds * 1000);
  return `${day(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function conversationTitle(conversation: Conversation, nameOf: NameOf): string {
  if (conversation.isSelf) return 'Saved messages';
  if (conversation.subject) return conversation.subject;
  return conversation.participants.map(nameOf).join(', ');
}

/** Full text for text messages, a short label for files, calls and buzzes. */
function messageText(message: ChatMessage, nameOf: NameOf): string {
  return readableMentions(searchableText(message) ?? messagePreview(message), nameOf);
}

/** A readable transcript of one chat. */
export function chatToText(conversation: Conversation, nameOf: NameOf): string {
  const lines = [
    `nostr.buzz chat: ${conversationTitle(conversation, nameOf)}`,
    `Exported ${stamp(Math.floor(Date.now() / 1000))}. Messages are end-to-end encrypted on Nostr; this file is not.`,
    '',
  ];
  for (const message of conversation.messages) {
    const [first, ...rest] = messageText(message, nameOf).split('\n');
    lines.push(`[${stamp(message.created_at)}] ${nameOf(message.pubkey)}: ${first}`);
    for (const line of rest) lines.push(`    ${line}`);
  }
  return `${lines.join('\n')}\n`;
}

/** Every chat as JSON, with the raw message tags kept so nothing is lost. */
export function chatsToJson(conversations: Conversation[], me: string, nameOf: NameOf): string {
  return JSON.stringify(
    {
      app: 'nostr.buzz',
      version: 1,
      exportedAt: new Date().toISOString(),
      account: nip19.npubEncode(me),
      chats: conversations.map((conversation) => ({
        id: conversation.id,
        title: conversationTitle(conversation, nameOf),
        group: conversation.group ? nip19.npubEncode(conversation.group.id) : undefined,
        members: conversation.participants.map((pubkey) => nip19.npubEncode(pubkey)),
        messages: conversation.messages.map((message) => ({
          id: message.id,
          from: nip19.npubEncode(message.pubkey),
          name: nameOf(message.pubkey),
          at: new Date(message.created_at * 1000).toISOString(),
          kind: message.kind,
          text: messageText(message, nameOf),
          // A view once message leaves without the key to its file.
          tags: (isViewOnce(message) ? withoutFile(message) : message).tags,
        })),
      })),
    },
    null,
    2,
  );
}

/** A file name like "nostr-buzz-alice-2026-11-29.txt" (letters in any script are kept). */
export function exportFileName(title: string, extension: string): string {
  const slug =
    title
      .normalize('NFKC')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'chat';
  return `nostr-buzz-${slug}-${day(new Date())}.${extension}`;
}

/**
 * Save a file: the share sheet on phones (so it can go to Files, Drive or a chat),
 * a normal download elsewhere. Resolves to false if the user closed the share sheet.
 */
export async function saveFile(name: string, content: BlobPart, type: string): Promise<boolean> {
  const file = new File([content], name, { type });
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  if (coarse && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return false;
      // Sharing failed for another reason: fall back to a download.
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}
