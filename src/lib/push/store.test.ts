import { expect, it } from 'vitest';
import { nip19 } from 'nostr-tools';

import { closeExactNotifications, followNotificationIds, mergeSocialGroup, notePreview, type PushState, socialAlertAllowed, socialGroupTag, splitReplies, updateCallWake, withReply } from './store';

const me = 'a'.repeat(64);
const friend = 'b'.repeat(64);
const stranger = 'c'.repeat(64);
const NOW = 1_800_000_000;

const state = (extra: Partial<PushState> = {}): PushState => ({
  me, enabled: true, previews: true, sound: true, buzzFromStrangers: false, muted: [], known: [], names: {}, groups: {}, groupMuted: {},
  socialRelays: ['wss://relay.example/'], ...extra,
});
const push = (type: 'like' | 'follow' | 'mention' | 'reply' | 'repost', actor: string) => ({ type, actor, owner: me });

it('applies a notification decline once to its own live call across competing pages', async () => {
  const id = '1'.repeat(64), until = Date.now() + 45_000;
  expect(await updateCallWake(me, friend, id, 'decline', until)).toBe(true);
  expect(await updateCallWake(me, friend, id, 'answer', until)).toBe(false);
  expect(await updateCallWake(me, stranger, id, 'consume-decline')).toBe(false);
  const claims = await Promise.all([updateCallWake(me, friend, id, 'consume-decline'), updateCallWake(me, friend, id, 'consume-decline')]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  expect(await updateCallWake(me, friend, id, 'check')).toBe(false);
  expect(await updateCallWake(me, friend, id, 'decline', until)).toBe(false);
});

it('drops a decline after the caller hangs up or the offer expires', async () => {
  const id = '2'.repeat(64);
  expect(await updateCallWake(me, friend, id, 'decline', Date.now() - 1)).toBe(false);
  expect(await updateCallWake(me, friend, id, 'decline', Date.now() + 45_000)).toBe(true);
  await updateCallWake(me, friend, id, 'close');
  expect(await updateCallWake(me, friend, id, 'consume-decline')).toBe(false);
});

it('dismisses a grouped banner only when every displayed message for its owner was read', async () => {
  const first = 'd'.repeat(64), second = 'e'.repeat(64);
  const data = { owner: me, lines: ['first', 'second'], envelope: second,
    messageRefs: [{ at: NOW, envelope: first }, { at: NOW, envelope: second }] };
  const closed: string[] = [];
  const registration = { getNotifications: async () => [
    { data, close: () => closed.push('read group') },
    { data: { ...data, owner: stranger }, close: () => closed.push('other account') },
    { data: { ...data, messageRefs: undefined }, close: () => closed.push('legacy group') },
    { data: { ...data, callId: 'ring' }, close: () => closed.push('call') },
  ] } as unknown as ServiceWorkerRegistration;
  await closeExactNotifications(registration, me, new Set([second]));
  expect(closed).toEqual([]);
  await closeExactNotifications(registration, me, new Set([first, second]));
  expect(closed).toEqual(['read group']);
});

it('recognizes old and current follow banners only for their recipient and exact event', async () => {
  const first = 'd'.repeat(64), second = 'e'.repeat(64);
  const profile = '/' + nip19.npubEncode(friend);
  const legacy = { data: { owner: me, url: profile }, tag: `social:${me}:${first}` };
  const modern = { data: { owner: me, socialType: 'follow' }, tag: `social:${me}:${second}` };
  const notices = [legacy, modern,
    { ...legacy, data: { owner: stranger, url: profile } },
    { ...legacy, tag: `social:${stranger}:${first}` },
    { ...legacy, data: { owner: me, url: '/' + nip19.noteEncode(first) } },
    { ...legacy, data: { ...legacy.data, socialType: 'like' } },
    { ...legacy, tag: friend },
  ];
  expect(notices.map(n => followNotificationIds(n, me))).toEqual([[first], [second], [], [], [], [], []]);
  const closed: number[] = [];
  const registration = { getNotifications: async () => notices.map((n, i) => ({ ...n, close: () => closed.push(i) })) } as unknown as ServiceWorkerRegistration;
  await closeExactNotifications(registration, me, new Set([first]));
  expect(closed).toEqual([0]);
});

it('alerts for anyone who is not blocked while the follows-only choice is off', () => {
  for (const type of ['like', 'follow', 'mention', 'reply', 'repost'] as const) {
    expect(socialAlertAllowed(state(), push(type, stranger))).toBe(true);
  }
});

it('with follows-only on, keeps mentions and replies from strangers quiet and nothing else', () => {
  const followsOnly = state({ mentionFollows: [friend] });
  expect(socialAlertAllowed(followsOnly, push('mention', friend))).toBe(true);
  expect(socialAlertAllowed(followsOnly, push('reply', friend))).toBe(true);
  expect(socialAlertAllowed(followsOnly, push('mention', stranger))).toBe(false);
  expect(socialAlertAllowed(followsOnly, push('reply', stranger))).toBe(false);
  expect(socialAlertAllowed(followsOnly, push('like', stranger))).toBe(true);
  expect(socialAlertAllowed(followsOnly, push('follow', stranger))).toBe(true);
  expect(socialAlertAllowed(followsOnly, push('repost', stranger))).toBe(true);
  // Following nobody with the choice on means no mention alerts at all.
  expect(socialAlertAllowed(state({ mentionFollows: [] }), push('mention', friend))).toBe(false);
});

it('never alerts when notifications are off, for another account, without relays, or from a blocked person', () => {
  expect(socialAlertAllowed(undefined, push('like', friend))).toBe(false);
  expect(socialAlertAllowed(state({ enabled: false }), push('like', friend))).toBe(false);
  expect(socialAlertAllowed(state({ me: stranger }), push('like', friend))).toBe(false);
  expect(socialAlertAllowed(state({ socialRelays: [] }), push('like', friend))).toBe(false);
  expect(socialAlertAllowed(state({ socialRelays: undefined }), push('like', friend))).toBe(false);
  expect(socialAlertAllowed(state({ blocked: [friend], mentionFollows: [friend] }), push('mention', friend))).toBe(false);
});

it('queues a reply typed into a notification, trimmed, and drops an empty one', () => {
  const one = withReply(undefined, { owner: me, room: friend, text: '  on my way  ', at: NOW });
  expect(one).toEqual([{ owner: me, room: friend, text: 'on my way', at: NOW }]);
  expect(withReply(one, { owner: me, room: friend, text: '   ', at: NOW })).toEqual(one);
  expect(withReply(undefined, { owner: me, room: friend, text: 'x'.repeat(9000), at: NOW })[0].text).toHaveLength(4000);
});

it('keeps only the newest replies when too many wait', () => {
  let waiting = withReply(undefined, { owner: me, room: friend, text: 'first', at: NOW });
  for (let index = 0; index < 25; index++) waiting = withReply(waiting, { owner: me, room: friend, text: `reply ${index}`, at: NOW });
  expect(waiting).toHaveLength(20);
  expect(waiting.at(-1)?.text).toBe('reply 24');
  expect(waiting.some(reply => reply.text === 'first')).toBe(false);
});

it('hands each account its own replies and drops the ones that waited too long', () => {
  const waiting = [
    { owner: me, room: friend, text: 'mine', at: NOW - 60 },
    { owner: stranger, room: friend, text: 'theirs', at: NOW - 60 },
    { owner: me, room: friend, text: 'stale', at: NOW - 3 * 24 * 60 * 60 },
  ];
  const { mine, rest } = splitReplies(waiting, me, NOW);
  expect(mine.map(reply => reply.text)).toEqual(['mine']);
  expect(rest.map(reply => reply.text)).toEqual(['theirs']);
  expect(splitReplies(undefined, me, NOW)).toEqual({ mine: [], rest: [] });
});

it('groups likes and reposts by note, and follows together, while mentions and replies stay one each', () => {
  const note = 'd'.repeat(64), id = 'e'.repeat(64);
  expect(socialGroupTag({ type: 'like', owner: me, id, target: note })).toBe(`social:${me}:like:${note}`);
  expect(socialGroupTag({ type: 'repost', owner: me, id, target: note })).toBe(`social:${me}:repost:${note}`);
  expect(socialGroupTag({ type: 'follow', owner: me, id })).toBe(`social:${me}:follow`);
  expect(socialGroupTag({ type: 'reply', owner: me, id, target: note })).toBe(`social:${me}:${id}`);
  expect(socialGroupTag({ type: 'mention', owner: me, id })).toBe(`social:${me}:${id}`);
});

it('adds a like to what is on screen, newest first, without read, repeated or other accounts’ likes', () => {
  const [one, two, three, four] = ['1', '2', '3', '4'].map(c => c.repeat(64));
  const prior = { owner: me, socialType: 'like', socialItems: [{ id: two, actor: friend }, { id: one, actor: stranger }, { id: 'bad', actor: friend }] };
  expect(mergeSocialGroup(prior, me, 'like', { id: three, actor: friend }, new Set([one])))
    .toEqual([{ id: three, actor: friend }, { id: two, actor: friend }]);
  // The same event delivered twice counts once.
  expect(mergeSocialGroup(prior, me, 'like', { id: two, actor: friend }, new Set()).map(item => item.id)).toEqual([two, one]);
  expect(mergeSocialGroup({ ...prior, owner: stranger }, me, 'like', { id: four, actor: friend }, new Set())).toHaveLength(1);
  expect(mergeSocialGroup({ ...prior, socialType: 'repost' }, me, 'like', { id: four, actor: friend }, new Set())).toHaveLength(1);
  const many = { owner: me, socialType: 'like', socialItems: Array.from({ length: 80 }, (_, i) => ({ id: i.toString(16).padStart(64, '0'), actor: friend })) };
  expect(mergeSocialGroup(many, me, 'like', { id: four, actor: friend }, new Set())).toHaveLength(64);
});

it('finds every follow in a grouped follow banner, so reading any of them clears it', async () => {
  const first = 'd'.repeat(64), second = 'e'.repeat(64);
  const grouped = { tag: `social:${me}:follow`, data: { owner: me, socialType: 'follow', receiptIds: [second, first],
    socialItems: [{ id: second, actor: friend }, { id: first, actor: stranger }] } };
  expect(followNotificationIds(grouped, me)).toEqual([second, first]);
  expect(followNotificationIds({ ...grouped, data: { ...grouped.data, socialType: 'like' } }, me)).toEqual([]);
  expect(followNotificationIds(grouped, stranger)).toEqual([]);
  const closed: string[] = [];
  const registration = { getNotifications: async () => [{ ...grouped, close: () => closed.push('follows') }] } as unknown as ServiceWorkerRegistration;
  await closeExactNotifications(registration, me, new Set([first]));
  expect(closed).toEqual(['follows']);
});

it('shows a reply as one short line with names for mentions and marks for media', () => {
  const nameOf = (pubkey: string) => pubkey === friend ? 'Sara' : 'someone';
  const npub = nip19.npubEncode(friend);
  const quoted = nip19.noteEncode('f'.repeat(64));
  expect(notePreview(`hi nostr:${npub}\n\nlook https://x.example/a.jpg nostr:${quoted}`, nameOf)).toBe('hi @Sara look 📷');
  expect(notePreview('clip https://x.example/v.mp4?t=3 and https://x.example/page', nameOf)).toBe('clip 🎬 and https://x.example/page');
  expect(notePreview('a'.repeat(300), nameOf)).toBe('a'.repeat(159) + '…');
  expect(notePreview(`nostr:${quoted}`, nameOf)).toBe('');
});
