import { z } from 'zod';

import { GROUP_JOIN_TAG, type GroupState, type GroupView, MAX_GROUP_MEMBERS } from '@/lib/groups/groups';
import { MAX_SLOW } from '@/lib/groups/slowMode';
import { MAX_TOPICS, topicsSchema } from '@/lib/groups/topics';
import { type ChatMessage, DM_KIND } from '@/lib/dm/types';

/**
 * Admins and what they may do.
 *
 * A full admin holds the group's identity key and signs its state. An admin with only some rights
 * never gets that key: what they do is a sealed kind 78 message in the group, and every member's
 * app applies it on top of the state if they have the right. The next full admin's app writes it
 * into the state. Full admins send the same message as a record, so together they are the log.
 */
export const RIGHTS = ['delete', 'pin', 'mute', 'add', 'info'] as const;
export type Right = (typeof RIGHTS)[number];
/** 'all' is a full admin; an empty list is a plain member. */
export type Rights = 'all' | Right[];

/** NIP-78 app data, always inside the group's encryption. */
export const GROUP_ACTION_KIND = 78;
export const GROUP_ACTION_D = 'nostr-buzz-group-action';

const pubkey = z.string().regex(/^[0-9a-f]{64}$/);
const actionSchema = z.object({
  do: z.enum(['mute', 'unmute', 'pin', 'unpin', 'info', 'topics', 'add', 'remove', 'role', 'channel', 'link']),
  who: z.array(pubkey).max(MAX_GROUP_MEMBERS).optional(),
  /** The pinned message. */
  id: pubkey.optional(),
  name: z.string().min(1).max(120).optional(),
  /** Empty takes it away. */
  about: z.string().max(1000).optional(),
  picture: z.string().max(2000).optional(),
  /** Slow mode in seconds; 0 turns it off. */
  slow: z.number().int().min(0).max(MAX_SLOW).optional().catch(undefined),
  topics: topicsSchema.optional(),
  rights: z.union([z.literal('all'), z.array(z.string()).max(20)]).optional(),
  /** `channel`: only admins post from now on. */
  on: z.boolean().optional(),
});
export type GroupAction = z.infer<typeof actionSchema>;

/** What each action needs. The others are for full admins only. */
const NEEDS: Partial<Record<GroupAction['do'], Right>> = {
  mute: 'mute', unmute: 'mute', pin: 'pin', unpin: 'pin', info: 'info', topics: 'info', add: 'add',
};

const read = new WeakMap<ChatMessage, GroupAction | null>();

export function readAction(message: ChatMessage): GroupAction | undefined {
  if (message.kind !== GROUP_ACTION_KIND || !message.via) return undefined;
  let action = read.get(message);
  if (action === undefined) {
    action = null;
    try {
      if (message.tags.some(([name, value]) => name === 'd' && value === GROUP_ACTION_D)) action = actionSchema.parse(JSON.parse(message.content));
    } catch {
      // Made by a newer version, or broken.
    }
    read.set(message, action);
  }
  return action ?? undefined;
}

const rightsIn = (state: Pick<GroupState, 'roles'>, who: string): string[] => state.roles?.[who] ?? [];
export const isStaff = (state: Pick<GroupState, 'admins' | 'roles'>, who: string) => state.admins.includes(who) || rightsIn(state, who).length > 0;

/** The state after an action. Whether its author may do it is checked before. */
export function applyAction(state: GroupState, action: GroupAction, at: number): GroupState {
  const who = action.who ?? [];
  switch (action.do) {
    case 'mute': {
      const muted = { ...state.muted };
      for (const one of who) if (!isStaff(state, one)) muted[one] = at;
      return { ...state, muted };
    }
    case 'unmute':
      return { ...state, muted: Object.fromEntries(Object.entries(state.muted ?? {}).filter(([one]) => !who.includes(one))) };
    case 'pin':
    case 'unpin': {
      const { id } = action;
      if (!id) return state;
      const others = (state.pinned ?? []).filter((one) => one !== id);
      return { ...state, pinned: action.do === 'pin' ? [id, ...others].slice(0, 20) : others };
    }
    case 'info':
      return {
        ...state,
        name: action.name ?? state.name,
        about: action.about === undefined ? state.about : action.about || undefined,
        picture: action.picture === undefined ? state.picture : action.picture || undefined,
        slow: action.slow === undefined ? state.slow : action.slow || undefined,
      };
    case 'topics':
      return { ...state, topics: action.topics?.length ? action.topics.slice(0, MAX_TOPICS) : undefined };
    case 'add':
      return { ...state, members: [...new Set([...state.members, ...who])].slice(0, MAX_GROUP_MEMBERS) };
    default:
      return state;
  }
}

/** Short ids of applied actions a state remembers; older ones are covered by a date. */
const MAX_DONE = 100;
const shortId = (id: string) => id.slice(0, 12);

/**
 * The state with what admins without the key did since it was signed (`actions`, oldest first).
 * The same object when there is nothing new.
 */
export function applyActions(state: GroupState, actions: readonly ChatMessage[]): GroupState {
  let next = state;
  const { from, done } = state.log ?? { from: 0, done: [] };
  const known = new Set(done);
  const applied: string[] = [];
  for (const message of actions) {
    if (message.created_at <= from || known.has(shortId(message.id))) continue;
    const action = readAction(message);
    const right = action && NEEDS[action.do];
    // Full admins sign the state itself: their messages are only the record of it.
    if (!right || state.admins.includes(message.pubkey) || !rightsIn(state, message.pubkey).includes(right)) continue;
    next = applyAction(next, action, message.created_at);
    applied.push(shortId(message.id));
  }
  if (applied.length === 0) return state;
  const all = [...done, ...applied];
  const dropped = new Set(all.slice(0, -MAX_DONE));
  const covered = actions.reduce((until, message) => (dropped.has(shortId(message.id)) ? Math.max(until, message.created_at) : until), from);
  return { ...next, log: { from: covered, done: all.slice(-MAX_DONE) } };
}

/** The state after someone's rights change. What they did before stays valid; nothing older gains from new rights. */
export function withRights(state: GroupState, who: string, rights: Rights, at: number): GroupState {
  const before = state.admins.includes(who) ? RIGHTS : rightsIn(state, who);
  const { [who]: _role, ...roles } = state.roles ?? {};
  const { [who]: _past, ...former } = state.former ?? {};
  const { [who]: _muted, ...muted } = state.muted ?? {};
  const others = state.admins.filter((one) => one !== who);
  const staff = rights === 'all' || rights.length > 0;
  return {
    ...state,
    admins: rights === 'all' ? [...others, who] : others,
    roles: rights === 'all' || rights.length === 0 ? roles : { ...roles, [who]: rights },
    former: rights === 'all' || before.length === 0 ? former : { ...former, [who]: { at, delete: before.includes('delete') } },
    muted: staff ? muted : state.muted,
    log: { from: Math.max(at, state.log?.from ?? 0), done: [] },
  };
}

type Staff = Pick<GroupView, 'admins' | 'roles' | 'former'>;

/** Whether a deletion of someone else's message counts, also when its author lost the right later. */
export function mayDelete({ admins, roles, former }: Staff, who: string, at: number): boolean {
  if (admins.includes(who) || roles[who]?.includes('delete')) return true;
  const past = former[who];
  return !!past?.delete && at <= past.at;
}

function mayAct({ admins, roles, former }: Staff, who: string, action: GroupAction, at: number): boolean {
  const right = NEEDS[action.do];
  return admins.includes(who) || (!!right && !!roles[who]?.includes(right)) || (former[who] !== undefined && at <= former[who].at);
}

export interface LogEntry {
  id: string;
  by: string;
  at: number;
  action: GroupAction | { do: 'join' | 'delete'; who?: string[] };
}

const MAX_LOG = 200;

/** What changed in a group and who did it, newest first. `list` is every message of the group. */
export function groupLog(list: readonly ChatMessage[], group: Staff): LogEntry[] {
  const authors = new Map(list.map((message) => [message.id, message.pubkey]));
  const entries: LogEntry[] = [];
  for (const message of list) {
    const { id, pubkey: by, created_at: at } = message;
    if (message.kind === DM_KIND.deletion) {
      const who = authors.get(message.tags.find(([name, value]) => name === 'e' && value)?.[1] ?? '');
      if (who && who !== by && mayDelete(group, by, at)) entries.push({ id, by, at, action: { do: 'delete', who: [who] } });
    } else if (message.kind === DM_KIND.chat) {
      if (message.tags.some(([name, value]) => name === 't' && value === GROUP_JOIN_TAG)) entries.push({ id, by, at, action: { do: 'join' } });
    } else {
      const action = readAction(message);
      if (action && mayAct(group, by, action, at)) entries.push({ id, by, at, action });
    }
  }
  return entries.sort((a, b) => b.at - a.at).slice(0, MAX_LOG);
}
