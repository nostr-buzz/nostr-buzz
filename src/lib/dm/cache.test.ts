import { expect, it } from 'vitest';

import { OUTBOX_PREFIX, restoreCached } from './cache';
import { DM_KIND, type ChatMessage } from './types';

const me = 'a'.repeat(64);
const peer = 'b'.repeat(64);
const NOW = 1_800_000_000;

const message = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id, pubkey: me, kind: DM_KIND.chat, created_at: NOW - 60, content: 'hello', tags: [['p', peer]],
  protocol: 'nip17', conversationId: peer, ...extra,
} as ChatMessage);

it('brings a text that never went out back as not delivered, so it is retried', () => {
  const unsent = message('1'.repeat(64));
  const { messages, sent } = restoreCached([{ eventId: OUTBOX_PREFIX + unsent.id, message: unsent }], NOW);
  expect(messages).toHaveLength(1);
  expect(messages[0].status).toBe('failed');
  expect(messages[0].envelopeId).toBeUndefined();
  expect(sent).toEqual([]);
});

it('shows a delivered text once and reports its outbox leftover for removal', () => {
  const text = message('2'.repeat(64));
  const wrapId = 'f'.repeat(64);
  const { messages, sent } = restoreCached([
    { eventId: OUTBOX_PREFIX + text.id, message: text },
    { eventId: wrapId, message: text },
  ], NOW);
  expect(messages).toHaveLength(1);
  expect(messages[0].status).toBeUndefined();
  expect(messages[0].envelopeId).toBe(wrapId);
  expect(sent).toEqual([OUTBOX_PREFIX + text.id]);
});

it('does not bring back a disappearing message that expired while the app was closed', () => {
  const gone = message('3'.repeat(64), { tags: [['p', peer], ['expiration', String(NOW - 1)]] });
  const kept = message('4'.repeat(64), { tags: [['p', peer], ['expiration', String(NOW + 600)]] });
  const { messages, sent } = restoreCached([
    { eventId: OUTBOX_PREFIX + gone.id, message: gone },
    { eventId: 'e'.repeat(64), message: kept },
  ], NOW);
  expect(messages.map(item => item.id)).toEqual([kept.id]);
  expect(sent).toEqual([]);
});
