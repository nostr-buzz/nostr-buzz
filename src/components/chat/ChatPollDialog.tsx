import { Plus, X } from 'lucide-react';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useDM } from '@/hooks/useDM';
import { chatPollText, MAX_POLL_OPTIONS } from '@/lib/dm/chatPoll';
import { t, tf } from '@/lib/i18n';

/** Ask a question in a chat with up to ten answers. */
export function ChatPollDialog({ conversationId, onClose }: { conversationId: string; onClose(): void }) {
  const { sendText } = useDM();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multi, setMulti] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const questionId = useId();
  const multiId = useId();

  const filled = options.map((option) => option.trim()).filter(Boolean);
  const valid = question.trim().length > 0 && filled.length >= 2;

  const setOption = (index: number, value: string) => setOptions(options.map((option, i) => (i === index ? value : option)));

  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    setError('');
    try {
      await sendText(conversationId, chatPollText({ question, options: filled, multi }));
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Couldn\'t send it'));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('New poll')}</DialogTitle></DialogHeader>
        <DialogBody className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={questionId}>{t('Question')}</Label>
            <Input id={questionId} value={question} maxLength={200} onChange={(event) => setQuestion(event.target.value)} />
          </div>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">{t('Answers')}</legend>
            {options.map((option, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input value={option} maxLength={80} aria-label={tf('Answer {n}', { n: index + 1 })}
                  onChange={(event) => setOption(index, event.target.value)} />
                {options.length > 2 && (
                  <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={tf('Remove answer {n}', { n: index + 1 })}
                    onClick={() => setOptions(options.filter((_, i) => i !== index))}>
                    <X />
                  </Button>
                )}
              </div>
            ))}
            {options.length < MAX_POLL_OPTIONS && (
              <Button variant="outline" size="sm" className="rounded-full" onClick={() => setOptions([...options, ''])}>
                <Plus /> {t('Add answer')}
              </Button>
            )}
          </fieldset>
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor={multiId} className="font-normal">{t('Allow more than one answer')}</Label>
            <Switch id={multiId} checked={multi} onCheckedChange={setMulti} />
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
