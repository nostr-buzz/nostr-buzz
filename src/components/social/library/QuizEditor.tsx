import type { NostrEvent } from '@nostrify/nostrify';
import { ImagePlus, Loader2, Plus, X } from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';

import { useDiscardPrompt } from '@/components/DiscardPrompt';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { usePublishLibrary } from '@/hooks/useLibrary';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { t, tf } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';
import { draftReady, emptyDraft, MAX_QUESTIONS, type QuizDraft, quizDraft, quizTemplate } from '@/lib/social/quiz';
import { cn } from '@/lib/utils';

const MAX_OPTIONS = 6;
const MAX_OUTCOMES = 12;

function Remove({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11" aria-label={label} disabled={disabled} onClick={onClick}><X /></Button>;
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="space-y-3"><h3 className="font-display font-bold">{title}</h3>{children}</section>;
}

/** Makes a quiz: "Which one are you?" or one with right answers. */
export default function QuizEditor({ base, onClose, onSaved }: { base?: NostrEvent; onClose: () => void; onSaved?: (event: NostrEvent) => void }) {
  const [initial] = useState<QuizDraft>(() => (base && quizDraft(base)) || emptyDraft());
  const [draft, setDraft] = useState(initial);
  const publish = usePublishLibrary();
  const upload = useUploadFile();
  const { toast } = useToast();
  const file = useRef<HTMLInputElement>(null);
  const placed = useRef<(url: string) => void>(undefined);
  const id = useId();
  const discard = useDiscardPrompt(JSON.stringify(draft) !== JSON.stringify(initial), onClose);
  const which = draft.type === 'which';
  const busy = publish.isPending || upload.isPending;
  const failed = (title: string) => (error: Error) => toast({ title, description: error.message, variant: 'destructive' });
  const patch = (next: Partial<QuizDraft>) => setDraft((now) => ({ ...now, ...next }));
  const outcome = (index: number, next: Partial<QuizDraft['outcomes'][number]>) => setDraft((now) => ({ ...now, outcomes: now.outcomes.map((item, at) => at === index ? { ...item, ...next } : item) }));
  const question = (index: number, next: (item: QuizDraft['questions'][number]) => QuizDraft['questions'][number]) => setDraft((now) => ({ ...now, questions: now.questions.map((item, at) => at === index ? next(item) : item) }));

  const pick = (done: (url: string) => void) => { placed.current = done; file.current?.click(); };
  const image = (value: string, set: (url: string) => void, label: string) => (
    <Button type="button" variant={value ? 'secondary' : 'outline'} size="icon" className="shrink-0 pointer-coarse:size-11" aria-label={value ? tf('Remove {name}', { name: label }) : label} title={label} disabled={busy} onClick={() => value ? set('') : pick(set)}>{value ? <X /> : <ImagePlus />}</Button>
  );
  const type = (next: QuizDraft['type']) => setDraft((now) => ({
    ...now, type: next,
    // An answer means something else in the other sort of quiz.
    questions: now.questions.map((item) => ({ ...item, options: item.options.map((option, at) => ({ ...option, target: next === 'which' ? Math.min(at, now.outcomes.length - 1) : at === 0 ? 1 : 0 })) })),
  }));
  const save = () => {
    const slug = `${draft.title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'quiz'}-${Date.now().toString(36)}`;
    publish.mutate({ template: quizTemplate(draft, slug, base), base }, { onSuccess: (event) => { onClose(); onSaved?.(event); }, onError: failed(t('Could not save')) });
  };

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open && !busy) discard.close(); }}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader><DialogTitle>{base ? t('Edit quiz') : t('Make a quiz')}</DialogTitle><DialogDescription>{t('Anyone on Nostr can see it.')}</DialogDescription></DialogHeader>
          <DialogBody className="space-y-6">
            <input ref={file} type="file" hidden accept="image/*,.heic,.heif" onChange={(event) => {
              const chosen = event.target.files?.[0];
              event.target.value = '';
              if (chosen) upload.mutate(chosen, { onSuccess: (tags) => { const url = sanitizeUrl(tags.find(([name]) => name === 'url')?.[1]); if (url) placed.current?.(url); }, onError: failed(t('Upload failed')) });
            }} />
            <ToggleGroup type="single" variant="outline" value={draft.type} onValueChange={(value) => { if (value === 'which' || value === 'test') type(value); }} aria-label={t('Type')} className="w-full">
              <ToggleGroupItem value="which" className="flex-1 pointer-coarse:h-11">{t('Which one are you?')}</ToggleGroupItem>
              <ToggleGroupItem value="test" className="flex-1 pointer-coarse:h-11">{t('Right answers')}</ToggleGroupItem>
            </ToggleGroup>
            <div className="space-y-2">
              <Label htmlFor={`${id}title`}>{t('Title')}</Label>
              <div className="flex gap-2"><Input id={`${id}title`} dir="auto" maxLength={120} value={draft.title} onChange={(event) => patch({ title: event.target.value })} />{image(draft.image, (url) => patch({ image: url }), t('Cover'))}</div>
              <Textarea dir="auto" rows={2} maxLength={400} value={draft.summary} aria-label={t('Summary')} placeholder={t('Summary')} onChange={(event) => patch({ summary: event.target.value })} />
            </div>

            {which && <Part title={t('Results')}>
              {draft.outcomes.map((item, index) => (
                <div key={index} className="space-y-2 rounded-2xl border p-3">
                  <div className="flex items-center gap-2">
                    <Input dir="auto" maxLength={80} value={item.label} aria-label={tf('Result {n}', { n: index + 1 })} placeholder={tf('Result {n}', { n: index + 1 })} onChange={(event) => outcome(index, { label: event.target.value })} />
                    {image(item.image, (url) => outcome(index, { image: url }), t('Photo'))}
                    <Remove label={tf('Remove result {n}', { n: index + 1 })} disabled={draft.outcomes.length <= 2} onClick={() => setDraft((now) => ({
                      ...now, outcomes: now.outcomes.filter((_, at) => at !== index),
                      questions: now.questions.map((asked) => ({ ...asked, options: asked.options.map((option) => ({ ...option, target: option.target > index ? option.target - 1 : Math.min(option.target, now.outcomes.length - 2) })) })),
                    }))} />
                  </div>
                  <Input dir="auto" maxLength={400} value={item.description} aria-label={t('Description')} placeholder={t('Description')} onChange={(event) => outcome(index, { description: event.target.value })} />
                </div>
              ))}
              {draft.outcomes.length < MAX_OUTCOMES && <Button type="button" variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => patch({ outcomes: [...draft.outcomes, { label: '', description: '', image: '' }] })}><Plus /> {t('Add a result')}</Button>}
            </Part>}

            <Part title={t('Questions')}>
              {draft.questions.map((item, index) => (
                <div key={index} className="space-y-2 rounded-2xl border p-3">
                  <div className="flex items-center gap-2">
                    <Input dir="auto" maxLength={300} className="font-medium" value={item.text} aria-label={tf('Question {n}', { n: index + 1 })} placeholder={tf('Question {n}', { n: index + 1 })} onChange={(event) => question(index, (now) => ({ ...now, text: event.target.value }))} />
                    <Remove label={tf('Remove question {n}', { n: index + 1 })} disabled={draft.questions.length <= 1} onClick={() => patch({ questions: draft.questions.filter((_, at) => at !== index) })} />
                  </div>
                  {item.options.map((option, at) => (
                    <div key={at} className="flex items-center gap-2 ps-3">
                      {!which && <button type="button" role="switch" aria-checked={option.target === 1} aria-label={t('Right answer')} title={t('Right answer')} onClick={() => question(index, (now) => ({ ...now, options: now.options.map((other, place) => ({ ...other, target: place === at ? 1 : 0 })) }))}
                        className={cn('size-6 shrink-0 rounded-full border-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', option.target === 1 ? 'border-emerald-600 bg-emerald-600' : 'border-muted-foreground/40')} />}
                      <Input dir="auto" maxLength={200} value={option.label} aria-label={tf('Answer {n}', { n: at + 1 })} placeholder={tf('Answer {n}', { n: at + 1 })} className="min-w-0 flex-1" onChange={(event) => question(index, (now) => ({ ...now, options: now.options.map((other, place) => place === at ? { ...other, label: event.target.value } : other) }))} />
                      {which && <div className="w-32 shrink-0"><Combobox aria-label={t('Speaks for')} value={String(option.target)} options={draft.outcomes.map((result, place) => ({ value: String(place), label: result.label.trim() || tf('Result {n}', { n: place + 1 }) }))}
                        onValueChange={(value) => question(index, (now) => ({ ...now, options: now.options.map((other, place) => place === at ? { ...other, target: Number(value) } : other) }))} /></div>}
                      <Remove label={tf('Remove answer {n}', { n: at + 1 })} disabled={item.options.length <= 2} onClick={() => question(index, (now) => ({ ...now, options: now.options.filter((_, place) => place !== at) }))} />
                    </div>
                  ))}
                  {item.options.length < MAX_OPTIONS && <Button type="button" variant="ghost" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => question(index, (now) => ({ ...now, options: [...now.options, { label: '', target: which ? Math.min(now.options.length, draft.outcomes.length - 1) : 0 }] }))}><Plus /> {t('Add an answer')}</Button>}
                </div>
              ))}
              {draft.questions.length < MAX_QUESTIONS && <Button type="button" variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => patch({ questions: [...draft.questions, { text: '', options: [{ label: '', target: which ? 0 : 1 }, { label: '', target: which ? 1 : 0 }] }] })}><Plus /> {t('Add a question')}</Button>}
            </Part>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={discard.close}>{t('Cancel')}</Button>
            <Button type="button" disabled={busy || !draftReady(draft)} onClick={save}>{busy && <Loader2 className="motion-safe:animate-spin" />}{base ? t('Save') : t('Publish')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {discard.prompt}
    </>
  );
}
