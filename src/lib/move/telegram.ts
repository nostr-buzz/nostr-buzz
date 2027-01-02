import { z } from 'zod';

import { t } from '@/lib/i18n';
import { type MovedChat, type MovedFile, type MovedMessage, typeOf, writers } from '@/lib/move/types';

/** Reads `result.json` of Telegram Desktop's export: one chat, or all of them. */

const piece = z.union([z.string(), z.object({ text: z.string(), type: z.string().optional(), href: z.string().optional() })]);
const words = z.union([z.string(), z.array(piece)]).catch('');
const messageSchema = z.object({
  id: z.number(),
  type: z.string(),
  date: z.string().optional(),
  date_unixtime: z.coerce.number().optional(),
  from: z.string().nullish(),
  from_id: z.string().nullish(),
  text: words.optional(),
  photo: z.string().optional(),
  file: z.string().optional(),
  file_name: z.string().optional(),
  media_type: z.string().optional(),
  sticker_emoji: z.string().optional(),
  duration_seconds: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  reply_to_message_id: z.number().optional(),
  location_information: z.object({ latitude: z.number(), longitude: z.number() }).optional(),
  contact_information: z.object({ first_name: z.string().optional(), last_name: z.string().optional(), phone_number: z.string().optional() }).optional(),
  poll: z.object({ question: words, answers: z.array(z.object({ text: words })) }).optional(),
});
type Exported = z.infer<typeof messageSchema>;
const chatSchema = z.object({ name: z.string().nullish(), type: z.string(), id: z.number(), messages: z.array(z.unknown()) });
const allSchema = z.object({
  personal_information: z.object({ user_id: z.number() }).optional(),
  chats: z.object({ list: z.array(z.unknown()) }),
});

const join = (text: z.infer<typeof words> | undefined): string => (typeof text === 'string' ? text
  : (text ?? []).map((part) => typeof part === 'string' ? part : part.href && part.href !== part.text ? `${part.text} (${part.href})` : part.text).join(''));

/** What a message says besides its text, when it isn't a file. */
function extra(message: Exported): string {
  const { location_information: place, contact_information: contact, poll } = message;
  if (place) return `https://www.openstreetmap.org/?mlat=${place.latitude}&mlon=${place.longitude}#map=16/${place.latitude}/${place.longitude}`;
  if (contact) return [contact.first_name, contact.last_name, contact.phone_number].filter(Boolean).join(' ');
  if (poll) return [`📊 ${join(poll.question)}`, ...poll.answers.map((answer) => `• ${join(answer.text)}`)].join('\n');
  return '';
}

function fileOf(message: Exported, has: (path: string) => boolean): MovedFile | undefined {
  const path = message.photo ?? message.file;
  // Telegram writes a sentence here for what was left out of the export.
  if (!path || !has(path) || /\.tgs$/i.test(path)) return undefined;
  const name = message.file_name ?? path.split('/').at(-1)!;
  return {
    path, name, type: typeOf(path), duration: message.duration_seconds, round: message.media_type === 'video_message',
    dim: message.width && message.height ? `${message.width}x${message.height}` : undefined,
  };
}

function readChat(data: unknown, has: (path: string) => boolean, account?: string): MovedChat | undefined {
  const parsed = chatSchema.safeParse(data);
  if (!parsed.success) return undefined;
  const { type, id } = parsed.data;
  const names = new Map<string, string>();
  const messages = parsed.data.messages.flatMap((entry): MovedMessage[] => {
    const read = messageSchema.safeParse(entry);
    if (!read.success || read.data.type !== 'message') return [];
    const message = read.data;
    const at = message.date_unixtime ?? Math.floor(Date.parse(message.date ?? '') / 1000);
    if (!Number.isFinite(at) || at <= 0) return [];
    const from = message.from_id ?? message.from ?? 'deleted';
    if (message.from) names.set(from, message.from);
    const file = fileOf(message, has);
    const left = !file && (message.photo || message.file) ? message.sticker_emoji ?? `📎 ${message.file_name ?? (message.photo ? 'photo' : message.media_type?.replaceAll('_', ' ') ?? 'file')}` : '';
    const text = [extra(message), join(message.text)].filter((part) => part.trim()).join('\n');
    const base = { at, from, number: message.id, answers: message.reply_to_message_id };
    if (!file && !left) return text ? [{ ...base, text }] : [];
    // In two parts also where the file was left out, so a later export with it fits in the same place.
    return [{ ...base, text: left, file }, ...(text ? [{ at, from, text, number: message.id, caption: true }] : [])];
  });
  if (!messages.length) return undefined;
  const people = writers(messages, (person) => names.get(person) ?? t('Deleted account'));
  const saved = type === 'saved_messages';
  const title = parsed.data.name ?? people[0].name;
  // In a chat of two the other one's number is the chat's own.
  const other = type === 'personal_chat' || type === 'bot_chat' ? `user${id}` : undefined;
  const me = account && people.some((person) => person.id === account) ? account
    : saved ? people[0].id : other && people.length <= 2 ? people.find((person) => person.id !== other)?.id : undefined;
  return { id: String(id), app: 'Telegram', title, people, messages, me, saved };
}

export function readTelegram(text: string, has: (path: string) => boolean): MovedChat[] {
  const data: unknown = JSON.parse(text);
  const all = allSchema.safeParse(data);
  if (!all.success) return [readChat(data, has) ?? []].flat();
  const account = all.data.personal_information && `user${all.data.personal_information.user_id}`;
  return all.data.chats.list.flatMap((chat) => readChat(chat, has, account) ?? []);
}
