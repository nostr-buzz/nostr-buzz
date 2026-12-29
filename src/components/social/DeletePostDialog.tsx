import type { NostrEvent } from '@nostrify/nostrify';
import { useState } from 'react';

import { AlertDialog, AlertDialogAction, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useSocialActions } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { GENERIC_REPOST, REPOST } from '@/lib/social/notes';

import { t } from '@/lib/i18n';
export function DeletePostDialog({ targets, relayHints, onClose }: { targets: readonly NostrEvent[]; relayHints?: string[]; onClose: () => void }) {
  const actions = useSocialActions();
  const { toast } = useToast();
  const [pending, setPending] = useState(false);
  const repost = targets[0]?.kind === REPOST || targets[0]?.kind === GENERIC_REPOST;
  async function remove() {
    if (pending) return;
    setPending(true);
    try {
      await actions.remove(targets, relayHints);
      toast({ title: repost ? t('Repost removed') : t('Post deleted') });
      onClose();
    } catch {
      setPending(false);
      toast({ title: t('Could not delete'), description: t('Check your connection and try again.'), variant: 'destructive' });
    }
  }
  return <AlertDialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>{repost ? t('Remove your repost?') : t('Delete your post?')}</AlertDialogTitle></AlertDialogHeader>
      <AlertDialogBody><AlertDialogDescription>
        {repost ? t('This removes your repost. The original stays available.') : t('Your relays will receive a deletion request. Other people may have saved copies.')}
      </AlertDialogDescription></AlertDialogBody>
      <AlertDialogFooter>
        <AlertDialogCancel disabled={pending}>{t('Cancel')}</AlertDialogCancel>
        <AlertDialogAction disabled={pending} className="bg-destructive text-white hover:bg-destructive/90"
          onClick={e => { e.preventDefault(); void remove(); }}>
          {pending ? t('Removing…') : repost ? t('Remove repost') : t('Delete post')}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
