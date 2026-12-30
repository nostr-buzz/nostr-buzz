import { DM_KIND, type Rumor } from '@/lib/dm/types';

/**
 * The message someone who came with an invite link sends to whoever invited them. The link carries
 * a code that only its owner's devices know: an answer with that code is no stranger's.
 */
const ANSWER_TAG = 'buzz-invite-accepted';
const CODE_TAG = 'invite-code';
/** What other apps show. */
export const INVITE_ANSWER = '👋 Invite accepted';

const CODE = /^[0-9a-f]{32}$/;
export const isInviteCode = (value: unknown): value is string => typeof value === 'string' && CODE.test(value);
export const newInviteCode = (): string => crypto.randomUUID().replaceAll('-', '');

export const inviteAnswerTags = (code: string | undefined): string[][] => [['t', ANSWER_TAG], ...(code ? [[CODE_TAG, code]] : [])];

export const isInviteAnswer = (message: Pick<Rumor, 'kind' | 'tags'>): boolean =>
  message.kind === DM_KIND.chat && message.tags.some(([name, value]) => name === 't' && value === ANSWER_TAG);

/** An answer to this person's own link, with its code. */
export const answersInvite = (message: Pick<Rumor, 'kind' | 'tags'>, code: string | undefined): boolean =>
  isInviteCode(code) && isInviteAnswer(message) && message.tags.some(([name, value]) => name === CODE_TAG && value === code);
