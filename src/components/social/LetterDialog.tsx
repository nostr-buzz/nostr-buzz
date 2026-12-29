import { Loader2, Minus, Plus, RotateCw, SmilePlus, Trash2 } from 'lucide-react';
import { type FormEvent, type PointerEvent, useRef, useState } from 'react';

import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { useDiscardPrompt } from '@/components/DiscardPrompt';
import { LetterCard } from '@/components/social/LetterCard';
import { PeoplePicker } from '@/components/social/PeoplePicker';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useSocialActions } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { type Font, FONTS, FRAME_IDS, FRAMES, type Letter, MAX_LETTER, MAX_STICKERS, PAPERS, type Sticker, writeLetter } from '@/lib/social/letters';
import { cn } from '@/lib/utils';

const fontName = (font: Font) => font === 'plain' ? t('Plain') : font === 'hand' ? t('Handwriting') : font === 'book' ? t('Serif') : t('Typewriter');
const choice = 'grid size-10 place-items-center rounded-full border text-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:size-11 aria-pressed:border-primary aria-pressed:ring-2 aria-pressed:ring-primary';

/** Writes a letter on its own paper: only the person it is for can read it. */
export function LetterDialog({ to, onClose }: { to?: string; onClose: () => void }) {
  const { user } = useCurrentUser();
  const own = useAuthor(user?.pubkey).data?.metadata;
  const actions = useSocialActions();
  const { toast } = useToast();
  const [people, setPeople] = useState<string[]>(to ? [to] : []);
  const [draft, setDraft] = useState<Letter>({ body: '', closing: t('With love,'), stickers: [], color: PAPERS[0], font: 'plain' });
  const [chosen, setChosen] = useState<number>();
  const [busy, setBusy] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const letter = { ...draft, signature: draft.signature ?? own?.display_name ?? own?.name ?? '' };
  const change = (part: Partial<Letter>) => setDraft((now) => ({ ...now, ...part }));
  const sticker = (index: number, part: Partial<Sticker>) => setDraft((now) => ({ ...now, stickers: now.stickers.map((item, at) => at === index ? { ...item, ...part } : item) }));
  const discard = useDiscardPrompt(!!draft.body.trim() || draft.stickers.length > 0, onClose);
  const picked = chosen === undefined ? undefined : draft.stickers[chosen];

  const drag = (index: number, event: PointerEvent<HTMLButtonElement>) => {
    setChosen(index);
    const box = card.current?.getBoundingClientRect();
    const target = event.currentTarget;
    if (!box) return;
    target.setPointerCapture(event.pointerId);
    const move = (next: globalThis.PointerEvent) => sticker(index, { x: Math.min(97, Math.max(3, (next.clientX - box.left) / box.width * 100)), y: Math.min(97, Math.max(3, (next.clientY - box.top) / box.height * 100)) });
    const stop = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', stop); target.removeEventListener('pointercancel', stop); };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', stop);
    target.addEventListener('pointercancel', stop);
  };
  const addSticker = (emoji: string, url?: string) => {
    const count = draft.stickers.length;
    if (count >= MAX_STICKERS) return;
    change({ stickers: [...draft.stickers, { ...(url ? { url, shortcode: emoji.replace(/:/g, '') } : { emoji, shortcode: 'emoji' }), x: 78 - (count % 4) * 18, y: 78, rotation: 0, scale: 1 }] });
    setChosen(count);
  };
  const ready = people.length === 1 && (!!draft.body.trim() || draft.stickers.length > 0);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!user || !ready || busy) return;
    setBusy(true);
    try {
      if (!user.signer.nip44) throw new Error(t('Your signer cannot seal letters.'));
      await actions.letter(people[0], await user.signer.nip44.encrypt(people[0], writeLetter(letter)));
      toast({ title: t('Letter sent') });
      onClose();
    } catch (error) {
      toast({ title: t('Could not send'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open && !busy) discard.close(); }}>
        <DialogContent className="sm:max-w-xl" onClick={(event) => event.stopPropagation()}>
          <form onSubmit={(event) => void send(event)} className="contents">
            <DialogHeader>
              <DialogTitle>{t('New letter')}</DialogTitle>
              <DialogDescription>{t('Only they can read it. That you wrote is public.')}</DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-5">
              <section aria-label={t('To')}><p className="mb-2 text-sm font-medium">{t('To')}</p><PeoplePicker people={people} onChange={(next) => setPeople(next.slice(-1))} max={2} /></section>
              <div ref={card}><LetterCard letter={letter} chosen={chosen} onSticker={drag} /></div>
              {picked && chosen !== undefined && (
                <div role="group" aria-label={t('Sticker')} className="flex justify-center gap-1">
                  <Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Smaller')} onClick={() => sticker(chosen, { scale: Math.max(0.5, picked.scale - 0.25) })}><Minus /></Button>
                  <Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Larger')} onClick={() => sticker(chosen, { scale: Math.min(4, picked.scale + 0.25) })}><Plus /></Button>
                  <Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Turn')} onClick={() => sticker(chosen, { rotation: picked.rotation >= 165 ? picked.rotation - 345 : picked.rotation + 15 })}><RotateCw /></Button>
                  <Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Remove')} onClick={() => { change({ stickers: draft.stickers.filter((_, at) => at !== chosen) }); setChosen(undefined); }}><Trash2 /></Button>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="letter-body">{t('Letter')}</Label>
                <Textarea id="letter-body" value={draft.body} maxLength={MAX_LETTER} rows={4} dir="auto" onChange={(event) => change({ body: event.target.value })} />
                <p className="text-end text-xs text-muted-foreground tabular-nums">{draft.body.length} / {MAX_LETTER}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2"><Label htmlFor="letter-closing">{t('Closing')}</Label><Input id="letter-closing" value={draft.closing ?? ''} maxLength={60} dir="auto" onChange={(event) => change({ closing: event.target.value })} /></div>
                <div className="space-y-2"><Label htmlFor="letter-name">{t('Signed')}</Label><Input id="letter-name" value={letter.signature} maxLength={60} dir="auto" onChange={(event) => change({ signature: event.target.value })} /></div>
              </div>
              <Choices label={t('Paper')}>{PAPERS.map((color) => <button key={color} type="button" aria-label={color} aria-pressed={draft.color === color} className={choice} style={{ backgroundColor: color }} onClick={() => change({ color })} />)}</Choices>
              <Choices label={t('Edge')}>
                <button type="button" aria-label={t('None')} aria-pressed={!draft.frame} className={choice} onClick={() => change({ frame: undefined })}><Minus className="size-4" /></button>
                {FRAME_IDS.map((frame) => <button key={frame} type="button" aria-label={[...FRAMES[frame]][0]} aria-pressed={draft.frame === frame} className={choice} onClick={() => change({ frame })}>{[...new Intl.Segmenter().segment(FRAMES[frame])][0].segment}</button>)}
              </Choices>
              <Choices label={t('Writing')}>{(Object.keys(FONTS) as Font[]).map((font) => <button key={font} type="button" aria-pressed={draft.font === font} className={cn(choice, 'w-auto px-4 text-sm pointer-coarse:w-auto')} style={{ fontFamily: FONTS[font].style }} onClick={() => change({ font })}>{fontName(font)}</button>)}</Choices>
              <div className="flex flex-wrap gap-2">
                <EmojiPicker onSelect={(emoji, custom) => addSticker(emoji, custom?.url)}><Button type="button" variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11" disabled={draft.stickers.length >= MAX_STICKERS}><SmilePlus /> {t('Add a sticker')}</Button></EmojiPicker>
                <EmojiPicker onSelect={(emoji, custom) => { if (!custom) change({ emoji }); }}><Button type="button" variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11">{draft.emoji ?? <SmilePlus />} {t('Pattern')}</Button></EmojiPicker>
                {draft.emoji && <Button type="button" variant="ghost" size="sm" className="rounded-full pointer-coarse:h-11" aria-pressed={!!draft.emblem} onClick={() => change({ emblem: !draft.emblem })}>{draft.emblem ? t('One large') : t('Many small')}</Button>}
                {draft.emoji && <Button type="button" variant="ghost" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => change({ emoji: undefined })}>{t('Remove pattern')}</Button>}
              </div>
            </DialogBody>
            <DialogFooter><Button type="submit" disabled={!ready || busy}>{busy && <Loader2 className="motion-safe:animate-spin" />}{t('Send')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {discard.prompt}
    </>
  );
}

function Choices({ label, children }: { label: string; children: React.ReactNode }) {
  return <section aria-label={label}><p className="mb-2 text-sm font-medium">{label}</p><div className="flex flex-wrap gap-2">{children}</div></section>;
}
