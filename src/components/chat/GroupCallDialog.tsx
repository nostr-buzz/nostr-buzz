import { Loader2, Phone, Video } from 'lucide-react';

import {
  AlertDialog, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { t, tf } from '@/lib/i18n';

/** Asks before many phones ring. */
export function GroupCallDialog({ asking, people, busy, onClose, onCall }: {
  asking: { video: boolean } | null;
  people: number;
  busy: boolean;
  onClose: () => void;
  onCall: (video: boolean) => void;
}) {
  return (
    <AlertDialog open={!!asking} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{asking?.video ? t('Video call the group?') : t('Call the group?')}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>
          <AlertDialogDescription>
            {people === 1 ? t('1 person will ring.') : tf('{n} people will ring.', { n: people })} {t('Group calls are not end-to-end encrypted.')}
          </AlertDialogDescription>
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t('Cancel')}</AlertDialogCancel>
          <Button disabled={busy} onClick={() => { if (asking) onCall(asking.video); }}>
            {busy ? <Loader2 className="motion-safe:animate-spin" /> : asking?.video ? <Video /> : <Phone />} {t('Call')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
