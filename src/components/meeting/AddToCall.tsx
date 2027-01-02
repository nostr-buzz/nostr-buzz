import { UserPlus } from 'lucide-react';
import { Suspense, useState } from 'react';

import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { MAX_GROUP_RING, ringGroup } from '@/lib/calls/groupCall';
import { groupRinger } from '@/lib/calls/groupRinger';
import { t } from '@/lib/i18n';
import { lazy } from '@/lib/lazy';

const NewChatDialog = lazy(() => import('@/components/chat/NewChatDialog').then((module) => ({ default: module.NewChatDialog })));

/** Rings more people into a group's call. */
export function AddToCall({ room, count }: { room: string; count: number }) {
  const { user } = useCurrentUser();
  const { canEncrypt, sendRoomSignal } = useDM();
  const [open, setOpen] = useState(false);
  const free = MAX_GROUP_RING + 1 - count;
  if (!user || !canEncrypt || free < 1) return null;
  return (
    <>
      <Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setOpen(true)} className="h-11 rounded-xl max-sm:w-11 max-sm:has-[>svg]:px-0">
        <UserPlus aria-hidden="true" /><span className="max-sm:sr-only">{t('Add people')}</span>
      </Button>
      {open && (
        <Suspense fallback={null}>
          <NewChatDialog open onOpenChange={setOpen} pick={{
            title: t('Add people'), confirmLabel: t('Call'), note: t('Group calls are not end-to-end encrypted.'), exclude: [], max: free,
            onConfirm: async (people) => ringGroup({ room }, people, false, groupRinger(sendRoomSignal, user.pubkey)),
          }} />
        </Suspense>
      )}
    </>
  );
}
