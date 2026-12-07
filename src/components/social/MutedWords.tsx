import { Hash, Loader2, Plus, X } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useBlockList, useMutedTerms, useMuteTermActions } from '@/hooks/useBlockList';
import { MAX_MUTE_TERM, parseMuteTerm } from '@/lib/blocklist';
import { t, tf } from '@/lib/i18n';

function Chip({ label, hashtag, onRemove }: { label: string; hashtag?: boolean; onRemove: () => void }) {
  return (
    <li className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted/50 ps-3 pe-1 text-sm">
      {hashtag && <Hash aria-hidden="true" className="-me-0.5 size-3.5 shrink-0 text-muted-foreground" />}
      <bdi className="min-w-0 truncate py-1.5">{label}</bdi>
      <Button type="button" variant="ghost" size="icon-sm" className="shrink-0 rounded-full pointer-coarse:size-9"
        aria-label={tf('Unmute {term}', { term: hashtag ? `#${label}` : label })} onClick={onRemove}>
        <X />
      </Button>
    </li>
  );
}

/** Words and hashtags to keep out of feeds, replies and notifications. */
export function MutedWordsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data } = useBlockList();
  const { words, hashtags } = useMutedTerms();
  const { mute, unmute } = useMuteTermActions();
  const [input, setInput] = useState('');
  const [adding, setAdding] = useState(false);
  const inputId = useId();
  const term = parseMuteTerm(input);
  const tooLong = input.trim().length > MAX_MUTE_TERM;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!term || adding) return;
    setAdding(true);
    if (await mute(term.tag, term.value)) setInput('');
    setAdding(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Muted words')}</DialogTitle>
          <DialogDescription>{t('Posts with these are hidden. Only you can see this list.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {data?.unreadable && (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm dark:bg-amber-400/10">
              {t('Some blocks are encrypted and this login can\'t read them.')}
            </p>
          )}
          <form onSubmit={(event) => void submit(event)} className="space-y-1.5">
            <label htmlFor={inputId} className="text-sm font-medium">{t('Word or #hashtag')}</label>
            <div className="flex gap-2">
              <Input id={inputId} value={input} onChange={(event) => setInput(event.target.value)} dir="auto" autoComplete="off"
                enterKeyHint="done" aria-invalid={tooLong} placeholder={t('e.g. spoilers or #crypto')} />
              <Button type="submit" className="shrink-0 rounded-full" disabled={!term || adding}>
                {adding ? <Loader2 className="motion-safe:animate-spin" /> : <Plus />}{t('Mute')}
              </Button>
            </div>
            {tooLong && <p className="text-sm text-destructive">{t('Too long.')}</p>}
          </form>
          {words.length + hashtags.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('Nothing muted yet.')}</p>
          ) : (
            <ul aria-label={t('Muted words')} className="flex flex-wrap gap-2">
              {hashtags.map(tag => <Chip key={`t:${tag}`} label={tag} hashtag onRemove={() => void unmute('t', tag)} />)}
              {words.map(word => <Chip key={`w:${word}`} label={word} onRemove={() => void unmute('word', word)} />)}
            </ul>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
