import { useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';

import { useBlockedSet } from '@/hooks/useBlockList';
import { useCalls } from '@/hooks/useCalls';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { toast } from '@/hooks/useToast';
import { liveMeeting, MAX_GROUP_RING, openGroupCall, ringGroup, subscribeGroupCall } from '@/lib/calls/groupCall';
import { groupCallText } from '@/lib/calls/groupCallMessage';
import { closeGroupRoom, rememberGroupRoom, sweepGroupRooms } from '@/lib/calls/groupRooms';
import { mintGroupRoom } from '@/lib/calls/protocol';
import type { Conversation } from '@/lib/dm/types';
import { SlowModeError } from '@/lib/groups/slowMode';
import { t } from '@/lib/i18n';
import { createMeeting, meetingError, meetingPath } from '@/lib/meetings/api';

/** Calling everyone in a group from its chat: their phones ring, and the call is a meeting. */
export function useGroupCall(conversation: Conversation) {
  const { user } = useCurrentUser();
  const { canEncrypt, sendText, sendRoomSignal } = useDM();
  const { supported, phase } = useCalls();
  const blocked = useBlockedSet();
  const navigate = useNavigate();
  const meeting = useSyncExternalStore(subscribeGroupCall, liveMeeting);
  const [busy, setBusy] = useState(false);
  const { group } = conversation;
  const people = group ? conversation.participants.filter((pubkey) => !blocked.has(pubkey)) : [];
  const able = !!user && !!group && group.channel === undefined && !group.removed && !group.readOnly && !conversation.isRequest && !conversation.importedFrom &&
    canEncrypt && supported && phase === 'idle' && !meeting && people.length > 0 && people.length <= MAX_GROUP_RING;

  /** True once the call is on and its page is open. */
  const start = async (video: boolean): Promise<boolean> => {
    if (!able || busy || !user || !group) return false;
    setBusy(true);
    const room = mintGroupRoom();
    try {
      sweepGroupRooms(user);
      // The service is not told which group it is.
      await createMeeting(room, 'Group call', '', user, AbortSignal.timeout(20_000));
      rememberGroupRoom(room, user.pubkey);
      try {
        await sendText(conversation.id, groupCallText(window.location.origin + meetingPath(room), video), { silent: true, nowOrNever: true });
      } catch (reason) {
        void closeGroupRoom(room, user);
        throw reason;
      }
      ringGroup({ chat: group.id, room }, people, video, (to, step, callId, withVideo, about) => sendRoomSignal(to, callId, step, undefined, withVideo, about));
      openGroupCall({ room, chat: group.id, title: group.name, video });
      void navigate(meetingPath(room));
      return true;
    } catch (reason) {
      toast({ title: t('Could not start the call'), description: reason instanceof SlowModeError ? reason.message : meetingError(reason), variant: 'destructive' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { able, people, busy, start };
}
