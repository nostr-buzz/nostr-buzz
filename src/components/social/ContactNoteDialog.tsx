import { type FormEvent, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuthor } from '@/hooks/useAuthor';
import { useContactNote } from '@/hooks/useContactNote';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { MAX_NICKNAME, MAX_NOTE, setContactNote } from '@/lib/contactNotes';
import { publicName } from '@/lib/format';
import { t } from '@/lib/i18n';

/** The user's own name for someone, and a note about them. Mounted only while open. */
export function ContactNoteDialog({ pubkey, onClose }: { pubkey: string; onClose: () => void }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const saved = useContactNote(pubkey);
  const author = useAuthor(pubkey);
  // Only what is typed here counts as changed: the rest follows what another device or tab saves.
  const [typedName, setName] = useState<string>();
  const [typedNote, setNote] = useState<string>();
  const name = typedName ?? saved?.name ?? '';
  const note = typedNote ?? saved?.note ?? '';
  const id = useId();
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!user) return;
    try {
      if (name.trim() !== (saved?.name ?? '') || note.trim() !== (saved?.note ?? '')) setContactNote(user.pubkey, pubkey, name, note);
      onClose();
    } catch {
      toast({ title: t('Could not save'), variant: 'destructive' });
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={save} className="contents">
          <DialogHeader>
            <DialogTitle>{t('Nickname and note')}</DialogTitle>
            <DialogDescription>{t('Only you see these.')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={`${id}-name`}>{t('Nickname')}</Label>
              <Input id={`${id}-name`} value={name} onChange={(event) => setName(event.target.value)} maxLength={MAX_NICKNAME} placeholder={publicName(pubkey, author.data?.metadata)} dir="auto" autoComplete="off" className="h-11" />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}-note`}>{t('Note')}</Label>
              <Textarea id={`${id}-note`} value={note} onChange={(event) => setNote(event.target.value)} maxLength={MAX_NOTE} dir="auto" className="max-h-48 min-h-24" />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" className="pointer-coarse:h-11" onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit" className="pointer-coarse:h-11">{t('Save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
