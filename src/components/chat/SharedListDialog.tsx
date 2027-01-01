import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useDM } from '@/hooks/useDM';
import { LIST_TITLE_MAX, listLines, sharedListText } from '@/lib/dm/sharedList';
import { t } from '@/lib/i18n';

/** Start a list that everyone in the chat can tick. */
export function SharedListDialog({ conversationId, onClose }: { conversationId: string; onClose(): void }) {
  const { sendText } = useDM();
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const titleId = useId();
  const itemsId = useId();
  const items = listLines(text);
  const valid = title.trim().length > 0 && items.length > 0;

  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    setError('');
    try {
      await sendText(conversationId, sharedListText({ title, items: items.map((item) => ({ text: item, done: false })) }));
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Couldn\'t send it'));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('New list')}</DialogTitle></DialogHeader>
        <DialogBody className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={titleId}>{t('Title')}</Label>
            <Input id={titleId} dir="auto" value={title} maxLength={LIST_TITLE_MAX} placeholder={t('Shopping')} onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={itemsId}>{t('One item on each line')}</Label>
            <Textarea id={itemsId} dir="auto" value={text} className="max-h-60 min-h-32" onChange={(event) => setText(event.target.value)} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button disabled={!valid || busy} onClick={() => void submit()}>{t('Send')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
