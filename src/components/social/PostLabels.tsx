import type { NostrEvent } from '@nostrify/nostrify';
import { Loader2, Plus, Tag, X } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { usePostLabels, useSetLabel } from '@/hooks/useLabels';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import { MAX_LABEL } from '@/lib/social/labels';

/** The labels on an opened post (NIP-32), from its author, the account and people it follows. */
export function PostLabels({ event }: { event: NostrEvent }) {
  const labels = usePostLabels(event);
  if (!labels.length) return null;
  return (
    <ul aria-label={t('Labels')} className="mt-3 flex flex-wrap gap-2">
      {labels.map(({ label, by }) => (
        <li key={label} className="inline-flex max-w-full items-center gap-1.5 rounded-full border bg-muted/50 px-3 py-1 text-sm">
          <Tag aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <bdi className="min-w-0 truncate">{label}</bdi>
          {by.length > 1 && <span className="text-muted-foreground tabular-nums">{by.length}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Add labels to a post, or take one's own back. Mounted only while open. */
export function LabelDialog({ event, onClose }: { event: NostrEvent; onClose: () => void }) {
  const labels = usePostLabels(event).filter((item) => item.mine);
  const set = useSetLabel();
  const { toast } = useToast();
  const [input, setInput] = useState('');
  const id = useId();
  const label = input.trim();
  const known = labels.some((item) => item.label.toLowerCase() === label.toLowerCase());
  const failed = (error: Error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' });
  const submit = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();
    if (label && !known && !set.isPending) set.mutate({ post: event, add: label }, { onSuccess: () => setInput(''), onError: failed });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('Labels')}</DialogTitle>
          <DialogDescription>{t('Labels are public and carry your name.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <form onSubmit={submit} className="flex gap-2">
            <label htmlFor={id} className="sr-only">{t('Label')}</label>
            <Input id={id} value={input} onChange={(change) => setInput(change.target.value)} maxLength={MAX_LABEL} dir="auto" autoComplete="off" placeholder={t('Label')} />
            <Button type="submit" className="shrink-0 rounded-full" disabled={!label || known || set.isPending}>
              {set.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Plus />}{t('Add')}
            </Button>
          </form>
          {labels.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {labels.map(({ label: name, mine }) => (
                <li key={name} className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted/50 ps-3 pe-1 text-sm">
                  <bdi className="min-w-0 truncate py-1.5">{name}</bdi>
                  <Button type="button" variant="ghost" size="icon-sm" className="shrink-0 rounded-full pointer-coarse:size-9" disabled={set.isPending}
                    aria-label={tf('Remove {name}', { name })} onClick={() => mine && set.mutate({ remove: mine }, { onError: failed })}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
