import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { t } from '@/lib/i18n';
import { formatPostTime as when } from '@/lib/social/postQueue';

/** A scheduled time must be at least this far ahead. */
const MIN_AHEAD_MS = 60_000;

/** `datetime-local` speaks local time as text. */
function toInputValue(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function presets(now: number): { label: string; at: number }[] {
  const at = (days: number, hour: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + days);
    date.setHours(hour, 0, 0, 0);
    return date.getTime();
  };
  const step = 5 * 60_000;
  const inHour = Math.ceil((now + 60 * 60_000) / step) * step;
  const evening = at(0, 20);
  return [
    { label: t('In 1 hour'), at: inHour },
    evening - now > 2 * 60 * 60_000 ? { label: t('This evening'), at: evening } : { label: t('Tomorrow evening'), at: at(1, 20) },
    { label: t('Tomorrow morning'), at: at(1, 9) },
  ];
}

/**
 * Choose when a post (or a chat message, with its own title and description) goes out. Mount it
 * only while open, so it starts from the current time.
 */
export function ScheduleDialog({ onOpenChange, value, onChange, title, description, clearable = true, clearLabel }: {
  onOpenChange: (open: boolean) => void;
  /** The chosen time in milliseconds, if any. */
  value?: number;
  onChange: (at: number | undefined) => void;
  title?: string;
  description?: string;
  /** Offer "Don't schedule" when a time is already set. */
  clearable?: boolean;
  /** The words of that button. */
  clearLabel?: string;
}) {
  const inputId = useId();
  const [now] = useState(() => Date.now());
  const [input, setInput] = useState(() => toInputValue(value ?? now + 60 * 60_000));
  const picked = new Date(input).getTime();
  const valid = Number.isFinite(picked) && picked - now >= MIN_AHEAD_MS;

  const choose = (at: number) => {
    onChange(at);
    onOpenChange(false);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm" onClick={(event) => event.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{title ?? t('Schedule post')}</DialogTitle>
          <DialogDescription>{description ?? t('Keep nostr.buzz open, or it posts when you next open it.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="grid gap-2">
            {presets(now).map(preset => (
              <button key={preset.label} type="button" onClick={() => choose(preset.at)}
                className="flex min-h-12 items-center justify-between gap-3 rounded-xl border px-4 py-2 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <span className="font-medium">{preset.label}</span>
                <span className="text-sm text-muted-foreground tabular-nums">{when(preset.at)}</span>
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <label htmlFor={inputId} className="text-sm font-medium">{t('Pick a time')}</label>
            <Input id={inputId} type="datetime-local" value={input} min={toInputValue(now + MIN_AHEAD_MS)}
              onChange={(event) => setInput(event.target.value)} aria-invalid={!valid} className="tabular-nums" />
            {!valid && <p className="text-sm text-destructive">{t('Choose a time in the future.')}</p>}
          </div>
        </DialogBody>
        <DialogFooter>
          {value !== undefined && clearable && (
            <Button variant="ghost" onClick={() => { onChange(undefined); onOpenChange(false); }}>{clearLabel ?? t('Don\'t schedule')}</Button>
          )}
          <Button disabled={!valid} onClick={() => choose(picked)}>{t('Set time')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
