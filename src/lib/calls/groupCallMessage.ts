import { isGroupRoom } from '@/lib/calls/protocol';

/** What a group's call leaves in its chat: readable in any app, and a card with Join in this one. */
export const groupCallText = (link: string, video: boolean): string => `${video ? '📹' : '📞'} Group call\n${link}`;

/** The room of a group call's message. The link's host is not used: the room opens on our own service. */
export function parseGroupCall(text: string): { room: string; video: boolean } | undefined {
  const found = /^(📞|📹) Group call\nhttps?:\/\/[^\s/]+\/meeting\/([a-z0-9-]+)$/u.exec(text.trim());
  return found && isGroupRoom(found[2]) ? { room: found[2], video: found[1] === '📹' } : undefined;
}
