import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, ImageIcon, Loader2, Pencil, Send, Trash2, X } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { acceptSocialEvent } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import {
  formatPostTime,
  type PostDraft,
  removeDraft,
  removeScheduled,
  type ScheduledPost,
  usePostDrafts,
  useScheduledPosts,
} from '@/lib/social/postQueue';

/** A scheduled time must be at least this far ahead. */
const MIN_AHEAD_MS = 60_000;

const when = formatPostTime;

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

/** Choose when a post goes out. Mount it only while open, so it starts from the current time. */
export function ScheduleDialog({ onOpenChange, value, onChange }: {
  onOpenChange: (open: boolean) => void;
  /** The chosen time in milliseconds, if any. */
  value?: number;
  onChange: (at: number | undefined) => void;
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
          <DialogTitle>{t('Schedule post')}</DialogTitle>
          <DialogDescription>{t('Keep nostr.buzz open, or it posts when you next open it.')}</DialogDescription>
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
          {value !== undefined && (
            <Button variant="ghost" onClick={() => { onChange(undefined); onOpenChange(false); }}>{t('Don\'t schedule')}</Button>
          )}
          <Button disabled={!valid} onClick={() => choose(picked)}>{t('Set time')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Shown in the composer while a time is set. */
export function ScheduleChip({ at, onEdit, onClear }: { at: number; onEdit: () => void; onClear: () => void }) {
  return (
    <div className="inline-flex max-w-full items-center gap-1 rounded-full bg-primary/15 ps-3 pe-1 text-sm text-amber-900 dark:text-amber-200">
      <CalendarClock aria-hidden="true" className="size-4 shrink-0" />
      <button type="button" onClick={onEdit} className="min-h-8 truncate rounded-full px-1 font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        {tf('Posts {when}', { when: when(at) })}
      </button>
      <Button type="button" variant="ghost" size="icon-sm" className="rounded-full" aria-label={t('Don\'t schedule')} onClick={onClear}>
        <X />
      </Button>
    </div>
  );
}

function DraftText({ draft }: { draft: PostDraft }) {
  return draft.text.trim()
    ? <p dir="auto" className="line-clamp-3 text-[15px] break-words whitespace-pre-wrap">{draft.text.trim()}</p>
    : <p className="text-[15px] text-muted-foreground italic">{t('Photos or videos only')}</p>;
}

function MediaCount({ draft }: { draft: PostDraft }) {
  if (!draft.media.length) return null;
  return <span className="inline-flex items-center gap-1"><ImageIcon aria-hidden="true" className="size-3.5" />{new Intl.NumberFormat(locale()).format(draft.media.length)}</span>;
}

/** Drafts and scheduled posts of one account. Opening one puts it back in the composer. */
export function DraftsDialog({ onOpenChange, owner, onOpen }: {
  onOpenChange: (open: boolean) => void;
  owner: string;
  /** `at` is set for a scheduled post being edited. */
  onOpen: (draft: PostDraft, at?: number) => void;
}) {
  const drafts = usePostDrafts(owner);
  const scheduled = useScheduledPosts(owner);
  const [tab, setTab] = useState(drafts.length === 0 && scheduled.length > 0 ? 'scheduled' : 'drafts');

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" onClick={(event) => event.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{t('Drafts')}</DialogTitle>
          <DialogDescription>{t('Saved on this device.')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="mb-3 w-full">
              <TabsTrigger value="drafts" className="flex-1">{t('Drafts')}<Count n={drafts.length} /></TabsTrigger>
              <TabsTrigger value="scheduled" className="flex-1">{t('Scheduled')}<Count n={scheduled.length} /></TabsTrigger>
            </TabsList>
            <TabsContent value="drafts" className="mt-0">
              {drafts.length === 0 ? <Empty>{t('No drafts yet.')}</Empty> : (
                <ul className="space-y-2">
                  {drafts.map(draft => (
                    <li key={draft.id} className="flex items-start gap-1 rounded-xl border bg-card p-1">
                      <button type="button" onClick={() => { removeDraft(owner, draft.id); onOpen(draft); onOpenChange(false); }}
                        className="min-w-0 flex-1 rounded-lg p-2 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                        <DraftText draft={draft} />
                        <span className="mt-1.5 flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
                          {when(draft.savedAt)}<MediaCount draft={draft} />
                        </span>
                      </button>
                      <Button variant="ghost" size="icon" className="mt-1 shrink-0 rounded-full text-muted-foreground" aria-label={t('Delete draft')}
                        onClick={() => removeDraft(owner, draft.id)}>
                        <Trash2 />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </TabsContent>
            <TabsContent value="scheduled" className="mt-0">
              {scheduled.length === 0 ? <Empty>{t('Nothing scheduled.')}</Empty> : (
                <ul className="space-y-2">
                  {scheduled.map(post => (
                    <ScheduledRow key={post.id} owner={owner} post={post}
                      onEdit={() => { removeScheduled(owner, post.id); onOpen(post.draft, post.event.created_at * 1000); onOpenChange(false); }} />
                  ))}
                </ul>
              )}
            </TabsContent>
          </Tabs>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function ScheduledRow({ owner, post, onEdit }: { owner: string; post: ScheduledPost; onEdit: () => void }) {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const { mutateAsync: publish } = useNostrPublish();
  const { toast } = useToast();
  const [sending, setSending] = useState(false);

  // Signed again with the time now: the scheduled copy carries its future time.
  const postNow = async () => {
    setSending(true);
    try {
      const event = await publish({ kind: post.event.kind, content: post.event.content, tags: post.event.tags });
      removeScheduled(owner, post.id);
      acceptSocialEvent(nostr, event);
      void queryClient.invalidateQueries({ queryKey: ['social', 'feed'] });
      toast({ title: t('Posted') });
    } catch (error) {
      toast({ title: t('Could not post'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };

  return (
    <li className="rounded-xl border bg-card p-3">
      <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-amber-800 tabular-nums dark:text-amber-300">
        <CalendarClock aria-hidden="true" className="size-4" />{when(post.event.created_at * 1000)}
      </p>
      <DraftText draft={post.draft} />
      {post.failedAt && <p role="status" className="mt-1 text-xs text-destructive">{t('Could not send yet. Trying again.')}</p>}
      <div className="mt-2 flex items-center justify-end gap-1">
        <span className="me-auto text-xs text-muted-foreground"><MediaCount draft={post.draft} /></span>
        <Button variant="ghost" size="icon" className="rounded-full text-muted-foreground" aria-label={t('Delete')}
          onClick={() => removeScheduled(owner, post.id)} disabled={sending}>
          <Trash2 />
        </Button>
        <Button variant="ghost" size="sm" className="rounded-full" onClick={onEdit} disabled={sending}><Pencil />{t('Edit')}</Button>
        <Button size="sm" className="rounded-full" onClick={() => void postNow()} disabled={sending}>
          {sending ? <Loader2 className="motion-safe:animate-spin" /> : <Send />}{t('Post now')}
        </Button>
      </div>
    </li>
  );
}

function Count({ n }: { n: number }) {
  return n > 0 ? <span className="ms-1.5 rounded-full bg-muted px-1.5 text-xs tabular-nums">{new Intl.NumberFormat(locale()).format(n)}</span> : null;
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">{children}</p>;
}
