import { Check, Plus, X } from 'lucide-react';
import { useId, useState } from 'react';

import { ScheduleDialog } from '@/components/ScheduleDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useDM } from '@/hooks/useDM';
import { chatPollText, MAX_POLL_OPTIONS } from '@/lib/dm/chatPoll';
import { nowSeconds } from '@/lib/dm/nip17';
import { t, tf } from '@/lib/i18n';
import { formatPostTime } from '@/lib/social/postQueue';
import { cn } from '@/lib/utils';

/** Ask a question in a chat with up to ten answers, until a closing time, or as a quiz. */
export function ChatPollDialog({ conversationId, onClose }: { conversationId: string; onClose(): void }) {
  const { sendText } = useDM();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multi, setMulti] = useState(false);
  const [quiz, setQuiz] = useState(false);
  const [right, setRight] = useState<number>();
  const [endsAt, setEndsAt] = useState<number>();
  const [pickingEnd, setPickingEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const questionId = useId();
  const multiId = useId();
  const quizId = useId();
  const endId = useId();

  const filled = options.map((option) => option.trim()).filter(Boolean);
  const rightFilled = right !== undefined && !!options[right]?.trim();
  const valid = question.trim().length > 0 && filled.length >= 2 && (!quiz || rightFilled);

  const setOption = (index: number, value: string) => setOptions(options.map((option, i) => (i === index ? value : option)));

  async function submit() {
    if (!valid || busy) return;
    if (endsAt && endsAt / 1000 <= nowSeconds()) {
      setError(t('Choose a time in the future.'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await sendText(conversationId, chatPollText({
        question,
        options: filled,
        multi: multi && !quiz,
        endsAt: endsAt && Math.floor(endsAt / 1000),
        // Empty answers are left out, so count the filled ones before it.
        right: quiz && right !== undefined ? options.slice(0, right).filter((option) => option.trim()).length : undefined,
      }));
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Couldn\'t send it'));
      setBusy(false);
    }
  }

  const remove = (index: number) => {
    setOptions(options.filter((_, i) => i !== index));
    if (right !== undefined && index <= right) setRight(index === right ? undefined : right - 1);
  };

  return (
    <>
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
                {quiz && (
                  <button type="button" aria-pressed={right === index} aria-label={tf('Answer {n} is right', { n: index + 1 })} onClick={() => setRight(index)}
                    className="grid size-10 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className={cn('grid size-6 place-items-center rounded-full border-2 border-muted-foreground/50', right === index && 'border-primary bg-primary text-primary-foreground')}>
                      {right === index && <Check className="size-4" aria-hidden="true" />}
                    </span>
                  </button>
                )}
                <Input value={option} maxLength={80} aria-label={tf('Answer {n}', { n: index + 1 })}
                  onChange={(event) => setOption(index, event.target.value)} />
                {options.length > 2 && (
                  <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={tf('Remove answer {n}', { n: index + 1 })}
                    onClick={() => remove(index)}>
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
          {quiz && !rightFilled && <p className="text-sm text-muted-foreground">{t('Mark the right answer.')}</p>}
          {!quiz && (
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={multiId} className="font-normal">{t('Allow more than one answer')}</Label>
              <Switch id={multiId} checked={multi} onCheckedChange={setMulti} />
            </div>
          )}
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor={quizId} className="font-normal">{t('Quiz with a right answer')}</Label>
            <Switch id={quizId} checked={quiz} onCheckedChange={setQuiz} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <span id={endId} className="text-sm">{t('Ends')}</span>
            <Button id={`${endId}-time`} variant="outline" size="sm" className="rounded-full tabular-nums" aria-labelledby={`${endId} ${endId}-time`}
              onClick={() => setPickingEnd(true)}>
              {endsAt ? formatPostTime(endsAt) : t('No end date')}
            </Button>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button disabled={!valid || busy} onClick={() => void submit()}>{t('Send')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {pickingEnd && (
      <ScheduleDialog onOpenChange={setPickingEnd} value={endsAt} onChange={(at) => { setEndsAt(at); setError(''); }}
        title={t('When does it end?')} description={t('Nobody can vote after this time.')} clearLabel={t('No end date')} />
    )}
    </>
  );
}
