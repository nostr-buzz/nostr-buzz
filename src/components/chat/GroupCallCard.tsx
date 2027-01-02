import { useQuery } from '@tanstack/react-query';
import { Phone, Video } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { useCalls } from '@/hooks/useCalls';
import { liveMeeting, openGroupCall, subscribeGroupCall } from '@/lib/calls/groupCall';
import { GROUP_CALL_SECONDS } from '@/lib/calls/groupRooms';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { t } from '@/lib/i18n';
import { getMeeting, meetingPath, MeetingServiceError } from '@/lib/meetings/api';

/** A group's call in its chat: a way in while it is on, and a record once it is over. */
export function GroupCallCard({ message, call, conversation }: {
  message: ChatMessage;
  call: { room: string; video: boolean };
  conversation: Conversation;
}) {
  const navigate = useNavigate();
  const { phase } = useCalls();
  const here = useSyncExternalStore(subscribeGroupCall, liveMeeting);
  // Only a recent one is looked up; every other card is a call long over.
  const room = useQuery({
    queryKey: ['group-call', call.room],
    queryFn: async ({ signal }) => {
      if (Date.now() / 1000 - message.created_at > GROUP_CALL_SECONDS) return 'over' as const;
      try {
        await getMeeting(call.room, signal);
        return 'on' as const;
      } catch (reason) {
        if (reason instanceof MeetingServiceError && reason.code === 'not_found') return 'over' as const;
        throw reason;
      }
    },
    staleTime: 15_000, retry: false,
  });
  const over = room.data === 'over';
  const Icon = call.video ? Video : Phone;
  return (
    <div className="grid w-60 max-w-full gap-3 py-1">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-current/10"><Icon aria-hidden="true" className="size-5" /></span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{t('Group call')}</p>
          <p className="truncate text-xs opacity-80">{over ? t('Ended') : call.video ? t('Video call') : t('Voice call')}</p>
        </div>
      </div>
      {!over && (
        <Button size="sm" className="rounded-full" disabled={here !== call.room && (!!here || phase !== 'idle')}
          onClick={() => {
            if (here !== call.room) openGroupCall({ room: call.room, chat: conversation.id, title: conversation.group?.name ?? t('Group call'), video: false });
            void navigate(meetingPath(call.room));
          }}>
          {here === call.room ? t('Return to call') : t('Join')}
        </Button>
      )}
    </div>
  );
}
