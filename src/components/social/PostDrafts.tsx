import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, ImageIcon, Loader2, Pencil, Send, Trash2, X } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDraftSyncOn } from '@/hooks/useDraftSync';
import { acceptSocialEvent } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import { setDraftSync } from '@/lib/social/draftSync';
import {
  formatPostTime,
  type PostDraft,
  removeDraft,
  removeScheduled,
  type ScheduledPost,
  usePostDrafts,
  useScheduledPosts,
} from '@/lib/social/postQueue';

const when = formatPostTime;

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
  const words = [draft.title, draft.text].map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean).join('\n');
  return words
    ? <p dir="auto" className="line-clamp-3 text-[15px] break-words whitespace-pre-wrap">{words}</p>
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
  const synced = useDraftSyncOn(owner);
  const encrypts = !!useCurrentUser().user?.signer.nip44;
  const syncId = useId();
  const [tab, setTab] = useState(drafts.length === 0 && scheduled.length > 0 ? 'scheduled' : 'drafts');

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" onClick={(event) => event.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{t('Drafts')}</DialogTitle>
          <DialogDescription>{synced ? t('Encrypted, on all your devices.') : t('Saved on this device.')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="mb-3 w-full">
              <TabsTrigger value="drafts" className="flex-1">{t('Drafts')}<Count n={drafts.length} /></TabsTrigger>
              <TabsTrigger value="scheduled" className="flex-1">{t('Scheduled')}<Count n={scheduled.length} /></TabsTrigger>
            </TabsList>
            <TabsContent value="drafts" className="mt-0">
              {encrypts && (
                <div className="mb-3 flex min-h-11 items-center justify-between gap-4 px-1">
                  <label htmlFor={syncId} className="text-[15px] font-medium">{t('Keep drafts on all my devices')}</label>
                  <Switch id={syncId} checked={synced} onCheckedChange={(on) => setDraftSync(owner, on)} />
                </div>
              )}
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
