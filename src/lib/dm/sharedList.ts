/**
 * Shared lists: tasks or shopping that everyone in a chat can tick, add to and take from. See NIP.md.
 *
 * The list is an ordinary encrypted text message that other apps show as readable lines:
 *
 *   📝 Shopping
 *   ☐ Milk
 *   ☑ Bread
 *   buzz-list-v1
 *
 * A change is a note (kind 9491) with `["shared-list", "<message id>"]` and an
 * `["item", "<id>", "open" | "done" | "gone", "<text>"]` tag per changed item. The newest note of an item counts.
 */
import { type ChatMessage, DM_KIND, type Rumor } from '@/lib/dm/types';

const LIST = 'shared-list';
const MARK = 'buzz-list-v1';
export const LIST_TITLE_MAX = 80;
export const LIST_ITEM_MAX = 120;
export const LIST_ITEMS_MAX = 100;

type ItemState = 'open' | 'done' | 'gone';
const STATES: ReadonlySet<string> = new Set<ItemState>(['open', 'done', 'gone']);

export interface ListItem {
  id: string;
  text: string;
  done: boolean;
  /** Who ticked it. Unknown for one that was sent ticked. */
  by?: string;
}

export interface ListChange {
  id: string;
  text: string;
  state: ItemState;
}

export interface SharedList {
  title: string;
  items: ListItem[];
  /** When it last changed (Unix seconds); 0 as it was sent. */
  at: number;
  /** A change made here is waiting for the network. */
  waiting: boolean;
}

const oneLine = (text: string, max: number) => [...text.replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();

/** The items of a text with one on each line. */
export function listLines(text: string): string[] {
  return text.split('\n').map((line) => oneLine(line, LIST_ITEM_MAX)).filter(Boolean).slice(0, LIST_ITEMS_MAX);
}

/** The list for people: also what Copy, an export and a Basic chat get. */
export function listPlainText(list: { title: string; items: readonly Pick<ListItem, 'text' | 'done'>[] }): string {
  return [`📝 ${oneLine(list.title, LIST_TITLE_MAX)}`, ...list.items.map(({ text, done }) => `${done ? '☑' : '☐'} ${text}`)].join('\n');
}

export const sharedListText = (list: Parameters<typeof listPlainText>[0]) => `${listPlainText(list)}\n${MARK}`;

export function parseSharedList(content: string): SharedList | undefined {
  if (!content.startsWith('📝 ') || !content.endsWith(`\n${MARK}`) || content.length > 40_000) return undefined;
  const [first, ...rows] = content.split('\n').slice(0, -1);
  const title = oneLine(first.slice('📝 '.length), LIST_TITLE_MAX);
  if (!title || rows.length > LIST_ITEMS_MAX) return undefined;
  const items: ListItem[] = [];
  for (const [index, row] of rows.entries()) {
    const match = /^([☐☑]) (.+)$/u.exec(row);
    const text = match && oneLine(match[2], LIST_ITEM_MAX);
    if (!text) return undefined;
    items.push({ id: String(index), text, done: match[1] === '☑' });
  }
  return { title, items, at: 0, waiting: false };
}

export function listNoteTags(messageId: string, changes: readonly ListChange[], expiration?: number): string[][] {
  return [
    [LIST, messageId],
    ...changes.map(({ id, state, text }) => ['item', id, state, text]),
    ['alt', 'Shared list update'],
    ...(expiration ? [['expiration', String(expiration)]] : []),
  ];
}

/** The list a note changes; undefined for anything else. */
export function listNoteId(note: Pick<Rumor, 'kind' | 'tags'>): string | undefined {
  if (note.kind !== DM_KIND.read) return undefined;
  const id = note.tags.find(([name]) => name === LIST)?.[1];
  return id && /^[0-9a-f]{64}$/.test(id) ? id : undefined;
}

/** The message with its list as the notes (oldest first) left it. Any other message comes back as it is. */
export function withList(message: ChatMessage, notes: readonly ChatMessage[] = []): ChatMessage {
  const list = message.kind === DM_KIND.chat ? parseSharedList(message.content) : undefined;
  if (!list) return message;
  if (!notes.length) return { ...message, list };
  const items = new Map<string, ListItem | undefined>(list.items.map((item) => [item.id, item]));
  for (const note of notes) {
    list.at = Math.max(list.at, note.created_at);
    if (note.status === 'failed') list.waiting = true;
    for (const [name, id, state, value = ''] of note.tags) {
      if (name !== 'item' || !id || !/^[0-9a-z]{1,16}$/.test(id) || !STATES.has(state)) continue;
      const text = oneLine(value, LIST_ITEM_MAX);
      // One taken off keeps its place, in case a tick made elsewhere at the same time brings it back.
      if (state === 'gone') items.set(id, undefined);
      else if (text) items.set(id, { id, text, done: state === 'done', ...(state === 'done' && { by: note.pubkey }) });
    }
  }
  list.items = [...items.values()].filter((item) => item !== undefined).slice(0, LIST_ITEMS_MAX);
  // Copied, forwarded, searched and exported as it is now.
  return { ...message, list, content: sharedListText(list) };
}

export const newItemId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 12);
