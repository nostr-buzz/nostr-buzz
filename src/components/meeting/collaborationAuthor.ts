import { t, tf } from '@/lib/i18n';
import type { Participant } from 'livekit-client';

export interface CollaborationAuthor {
  identity: string;
  name: string;
}

// Capture the SDK name at receipt, while the participant is still in the room.
export function collaborationAuthor({ identity, name }: Pick<Participant, 'identity' | 'name'>): CollaborationAuthor {
  const displayName = name?.slice(0, 160).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '').trim();
  const fallback = identity.length > 24 ? tf('Guest · {id}', { id: `${identity.slice(0, 6)}…${identity.slice(-4)}` }) : identity;
  return { identity, name: displayName || fallback || t('Guest') };
}

/** Their name, marked when it is this person's own. */
export function authorLabel(author: CollaborationAuthor, room: { localParticipant: { identity: string } }) {
  return author.identity === room.localParticipant.identity ? tf('{name} (you)', { name: author.name }) : author.name;
}
