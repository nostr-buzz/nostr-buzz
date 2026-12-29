import { ARTICLE_KIND } from '@/lib/social/articles';
import { ZAP_GOAL } from '@/lib/social/goals';
import { HIGHLIGHT } from '@/lib/social/highlights';
import { isLibraryKind } from '@/lib/social/library';
import { LIVE_CHAT } from '@/lib/social/live';
import { PICTURE, SHORT_VIDEO, SHORT_VIDEO_ADDRESSABLE, VIDEO, VIDEO_ADDRESSABLE } from '@/lib/social/media';
import { COMMENT, GENERIC_REPOST, NOTE, PUBLIC_MESSAGE, REPOST } from '@/lib/social/notes';
import { POLL } from '@/lib/social/polls';
import { FILE, THREAD, VOICE, VOICE_REPLY } from '@/lib/social/postKinds';
import { CHAT_MESSAGE } from '@/lib/social/publicChats';
import { GROUP_CHAT } from '@/lib/social/relayGroups';

/** Kinds whose text reads as a post. Others say what they are and offer apps that open them (NIP-89). */
const DRAWN = new Set([
  NOTE, REPOST, GENERIC_REPOST, COMMENT, POLL, ZAP_GOAL, HIGHLIGHT, ARTICLE_KIND, PICTURE, VIDEO, SHORT_VIDEO, VIDEO_ADDRESSABLE,
  SHORT_VIDEO_ADDRESSABLE, LIVE_CHAT, GROUP_CHAT, CHAT_MESSAGE,
  PUBLIC_MESSAGE, THREAD, VOICE, VOICE_REPLY, FILE,
]);

export const isDrawnKind = (kind: number): boolean => DRAWN.has(kind) || isLibraryKind(kind);
