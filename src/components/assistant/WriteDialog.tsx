import { AudioLines, Languages, Loader2, Sparkles, Undo2 } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { AiSetup } from '@/components/assistant/AiSetup';
import { DictationBar } from '@/components/dictation/DictationBar';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useAi } from '@/hooks/useAi';
import { useDictation } from '@/hooks/useDictation';
import { useToast } from '@/hooks/useToast';
import { cleanDraft, drafting, type Rewrite, rewriting, translating } from '@/lib/ai/assistant';
import { askAi, isTooLong, warmAi } from '@/lib/ai/model';
import { englishName, spokenLanguages } from '@/lib/dictation/languages';
import { insertSpoken } from '@/lib/dictation/text';
import { t } from '@/lib/i18n';

const REWRITES: { how: Rewrite; label: string }[] = [
  { how: 'fix', label: 'Fix mistakes' },
  { how: 'shorter', label: 'Shorter' },
  { how: 'longer', label: 'Longer' },
  { how: 'friendly', label: 'Friendlier' },
  { how: 'formal', label: 'More formal' },
];

/** Writes a text from a wish, or reworks the one already there. Nothing is sent: it goes back into the field. */
export function WriteDialog({ draft, forWhat, onUse, onClose }: { draft: string; forWhat: 'message' | 'post'; onUse: (text: string) => void; onClose: () => void }) {
  const { status, progress } = useAi();
  const ready = status === 'available' && progress === undefined;
  const { toast } = useToast();
  const [wish, setWish] = useState('');
  const [text, setText] = useState(draft.trim());
  /** Earlier versions, to go back to. */
  const [earlier, setEarlier] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const running = useRef<AbortController | undefined>(undefined);
  const wishField = useRef<HTMLTextAreaElement>(null);
  const dictation = useDictation((words) => insertSpoken(wishField.current, words, setWish));
  const wishId = useId();
  const textId = useId();
  const languages = useMemo(() => spokenLanguages(), []);
  useEffect(() => { if (ready) warmAi(); }, [ready]);
  useEffect(() => () => running.current?.abort(), []);

  const run = async (what: ReturnType<typeof rewriting>) => {
    const before = text;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    try {
      const written = cleanDraft(await askAi({ ...what, signal: controller.signal, onText: setText }));
      if (!written) throw new Error('Empty');
      setText(written);
      if (before) setEarlier((all) => [...all, before]);
    } catch (error) {
      setText(before);
      if (!controller.signal.aborted) toast({ title: isTooLong(error) ? t('This text is too long') : t('No answer. Try again.'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  const write = () => { if (wish.trim() && !busy && !dictation.active) void run(drafting(forWhat, wish.trim())); };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Write with the assistant')}</DialogTitle>
          <DialogDescription>{t('It runs in your browser. What you ask stays on this device.')}</DialogDescription>
        </DialogHeader>
        {!ready ? <DialogBody><AiSetup /></DialogBody> : (
          <>
            <DialogBody className="space-y-4">
              {text || busy ? (
                <div className="space-y-3">
                  <label htmlFor={textId} className="sr-only">{t('Text')}</label>
                  <Textarea id={textId} value={text} readOnly={busy} aria-busy={busy} dir="auto" className="max-h-72 min-h-28 resize-none md:text-base" onChange={(event) => setText(event.target.value)} />
                  <div className="flex flex-wrap gap-2">
                    {REWRITES.map(({ how, label }) => (
                      <Button key={how} type="button" variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" disabled={busy || !text.trim()} onClick={() => void run(rewriting(how, text))}>{t(label)}</Button>
                    ))}
                    <Combobox size="sm" value={undefined} placeholder={t('Translate')} icon={<Languages />} aria-label={t('Translate to')} options={languages} disabled={busy || !text.trim()}
                      onValueChange={(code) => void run(translating(englishName(code), text))} className="w-auto rounded-full pointer-coarse:h-11" contentClassName="w-64" />
                    {earlier.length > 0 && !busy && (
                      <Button type="button" variant="ghost" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => { setText(earlier[earlier.length - 1]); setEarlier(earlier.slice(0, -1)); }}><Undo2 className="rtl:-scale-x-100" /> {t('Undo')}</Button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <label htmlFor={wishId} className="font-medium">{t('What should it say?')}</label>
                  <Textarea ref={wishField} id={wishId} autoFocus value={wish} dir="auto" rows={3} className="md:text-base" placeholder={t('Invite Sara to dinner on Friday')} onChange={(event) => setWish(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                      event.preventDefault();
                      write();
                    }} />
                  {dictation.active || dictation.choosing ? <DictationBar dictation={dictation} />
                    : dictation.offered && <Button type="button" variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" onClick={dictation.start}><AudioLines aria-hidden="true" /> {t('Dictate')}</Button>}
                </div>
              )}
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
              {text || busy
                ? <Button type="button" disabled={busy || !text.trim()} onClick={() => { onUse(text.trim()); onClose(); }}>{busy && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />} {t('Use')}</Button>
                : <Button type="button" disabled={!wish.trim() || dictation.active} onClick={write}><Sparkles aria-hidden="true" /> {t('Write')}</Button>}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
