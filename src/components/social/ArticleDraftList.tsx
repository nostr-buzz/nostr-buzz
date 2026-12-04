import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { CustomEmojiText } from '@/components/CustomEmoji';
import { FeedEmpty } from '@/components/social/FeedList';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { type ArticleDraft, editDraftRoute, isTabOnlyDraft, readDrafts, removeDraft, watchDrafts } from '@/lib/social/articleDrafts';

import { t, tf } from '@/lib/i18n';
export function ArticleDraftList({ pubkey }: { pubkey: string }) {
  const [drafts, setDrafts] = useState(() => readDrafts(pubkey));
  const [selected, setSelected] = useState<ArticleDraft>();
  const [notice, setNotice] = useState('');

  useEffect(() => watchDrafts(pubkey, () => setDrafts(readDrafts(pubkey))), [pubkey]);

  function confirmDelete() {
    if (!selected) return;
    const result = removeDraft(pubkey, selected);
    if (result === 'changed') setNotice(t('This draft changed. Review the latest version before deleting it.'));
    else if (result === 'unavailable') setNotice(t('Could not delete this draft. Check your device storage and try again.'));
    else setNotice(t('Draft deleted.'));
    setDrafts(readDrafts(pubkey));
  }

  return (
    <section aria-label={t('My drafts')}>
      {notice && <p role="status" className="px-4 pt-4 text-sm sm:px-6">{notice}</p>}
      {!drafts.length && <FeedEmpty>{t('No drafts on this device yet. Start a new draft to save it here as you write.')}</FeedEmpty>}
      {drafts.map(draft => {
        const title = draft.title.trim() || draft.body.trim().slice(0, 48) || t('Untitled draft');
        const description = draft.summary.trim() || (draft.title.trim() && draft.body.trim().slice(0, 200));
        return (
          <article key={draft.identifier} className="flex items-start gap-4 border-b px-4 py-4 sm:px-6">
            <div className="min-w-0 flex-1 space-y-1">
              <Link to={editDraftRoute(draft.identifier)} className="block space-y-1 rounded-sm hover:text-primary focus-visible:ring-2 focus-visible:ring-ring">
                <h2 dir="auto" className="line-clamp-2 text-xl leading-tight font-bold tracking-tight wrap-anywhere"><CustomEmojiText text={title} tags={draft.emojiTags ?? []} /></h2>
                {description && <p dir="auto" className="line-clamp-2 wrap-anywhere text-muted-foreground"><CustomEmojiText text={description} tags={draft.emojiTags ?? []} /></p>}
              </Link>
              <p className="text-xs text-muted-foreground">
                {isTabOnlyDraft(pubkey, draft.identifier) ? t('Saved in this tab') : t('Saved on this device')}
                · <RelativeTime seconds={draft.updated / 1000} />
              </p>
            </div>
            <AlertDialog onOpenChange={open => setSelected(open ? draft : undefined)}>
              <AlertDialogTrigger asChild>
                <Button variant="ghost" size="icon" className="rounded-full text-muted-foreground hover:text-destructive" aria-label={tf('Delete draft: {title}', { title })}>
                  <Trash2 aria-hidden="true" />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('Delete draft?')}</AlertDialogTitle>
                  <AlertDialogDescription className="wrap-anywhere">
                    {t('“{title}” will be removed from your drafts on this device. This cannot be undone.').split('{title}')[0]}<bdi>{title}</bdi>{t('“{title}” will be removed from your drafts on this device. This cannot be undone.').split('{title}')[1]}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
                  <AlertDialogAction variant="destructive" onClick={confirmDelete}>{t('Delete draft')}</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </article>
        );
      })}
    </section>
  );
}
