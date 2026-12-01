import type { NostrEvent } from '@nostrify/nostrify';
import { useState } from 'react';

import { AlertDialog, AlertDialogAction, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useSocialActions } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { NOTE } from '@/lib/social/notes';

export function DeletePostDialog({ targets, relayHints, onClose }: { targets: readonly NostrEvent[]; relayHints?: string[]; onClose: () => void }) {
  const actions = useSocialActions();
  const { toast } = useToast();
  const [pending, setPending] = useState(false);
  const repost = targets[0]?.kind !== NOTE;
  async function remove() {
    if (pending) return;
    setPending(true);
    try {
      await actions.remove(targets, relayHints);
      toast({ title: repost ? 'Repost removed' : 'Post deleted' });
      onClose();
    } catch {
      setPending(false);
      toast({ title: 'Could not delete', description: 'Check your connection and try again.', variant: 'destructive' });
    }
  }
  return <AlertDialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>{repost ? 'Remove your repost?' : 'Delete your post?'}</AlertDialogTitle></AlertDialogHeader>
      <AlertDialogBody><AlertDialogDescription>
        {repost ? 'This removes your repost. The original stays available.' : 'Your relays will receive a deletion request. Other people may have saved copies.'}
      </AlertDialogDescription></AlertDialogBody>
      <AlertDialogFooter>
        <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
        <AlertDialogAction disabled={pending} className="bg-destructive text-white hover:bg-destructive/90"
          onClick={e => { e.preventDefault(); void remove(); }}>
          {pending ? 'Removing…' : repost ? 'Remove repost' : 'Delete post'}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
