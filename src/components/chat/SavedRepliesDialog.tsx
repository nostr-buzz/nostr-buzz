import { MessageSquareText, Pencil, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useSavedReplies } from '@/hooks/useSavedReplies';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { MAX_REPLY_LENGTH, MAX_SAVED_REPLIES, putSavedReply, type SavedReply, setSavedReplies } from '@/lib/savedReplies';

/** Pick a saved reply for the message box, or write, change and delete them. Mounted while it is open. */
export function SavedRepliesDialog({ owner, draft, onPick, onClose }: {
  owner: string;
  /** What is in the message box, offered as the text of a new reply. */
  draft: string;
  /** Called once the dialog has gone, so the box can take the focus. */
  onPick: (text: string) => void;
  onClose: () => void;
}) {
  const replies = useSavedReplies(owner);
  const { toast } = useToast();
  const [open, setOpen] = useState(true);
  const [editing, setEditing] = useState<SavedReply>();
  const picked = useRef<string>(undefined);
  const known = replies.some(({ id }) => id === editing?.id);

  const change = (work: () => void) => {
    try {
      work();
      setEditing(undefined);
    } catch {
      toast({ title: t('Could not save'), variant: 'destructive' });
    }
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (editing?.text.trim()) change(() => putSavedReply(owner, editing));
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent flush className="gap-0 sm:max-w-md" onCloseAutoFocus={(event) => {
        if (picked.current !== undefined) {
          event.preventDefault();
          onPick(picked.current);
        }
        onClose();
      }}>
        <DialogHeader className="px-6 pt-6 pb-3">
          <DialogTitle>{!editing ? t('Saved replies') : known ? t('Edit reply') : t('New reply')}</DialogTitle>
          <DialogDescription className={editing ? 'sr-only' : undefined}>{t('In a chat, type / to find one.')}</DialogDescription>
        </DialogHeader>
        {editing ? (
          <form className="contents" onSubmit={save}>
            <DialogBody className="px-6 py-1">
              <Textarea autoFocus value={editing.text} onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                maxLength={MAX_REPLY_LENGTH} dir="auto" aria-label={t('Message')} placeholder={t('Message')} className="max-h-60 min-h-28" />
            </DialogBody>
            <DialogFooter className="px-6 py-4">
              {known && <Button type="button" variant="ghost" className="text-destructive pointer-coarse:h-11 sm:me-auto"
                onClick={() => change(() => setSavedReplies(owner, replies.filter(({ id }) => id !== editing.id)))}><Trash2 /> {t('Delete')}</Button>}
              <Button type="button" variant="outline" className="pointer-coarse:h-11" onClick={() => setEditing(undefined)}>{t('Cancel')}</Button>
              <Button type="submit" className="pointer-coarse:h-11" disabled={!editing.text.trim()}>{t('Save')}</Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            <DialogBody className="px-3 pb-2">
              {replies.length ? <ul>{replies.map((reply) => (
                <li key={reply.id} className="flex items-center gap-1">
                  <button type="button" onClick={() => { picked.current = reply.text; setOpen(false); }}
                    className="flex min-h-12 min-w-0 flex-1 items-center rounded-xl px-3 py-2 text-start transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                    <span dir="auto" className="line-clamp-3 min-w-0 flex-1 text-start [overflow-wrap:anywhere]">{reply.text}</span>
                  </button>
                  <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 rounded-full text-muted-foreground" aria-label={t('Edit reply')} onClick={() => setEditing(reply)}><Pencil /></Button>
                </li>
              ))}</ul> : (
                <div className="flex flex-col items-center gap-3 px-6 py-8 text-center text-muted-foreground">
                  <MessageSquareText aria-hidden="true" className="size-8" />
                  <p>{t('Keep the answers you often write.')}</p>
                </div>
              )}
            </DialogBody>
            <DialogFooter className="px-6 pt-2 pb-6">
              <Button type="button" className="w-full pointer-coarse:h-11" disabled={replies.length >= MAX_SAVED_REPLIES}
                onClick={() => setEditing({ id: crypto.randomUUID(), text: draft.trim().slice(0, MAX_REPLY_LENGTH) })}>
                <Plus /> {t('New reply')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
