import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, FolderOpen, ImagePlus, Loader2 } from 'lucide-react';
import { verifyEvent } from 'nostr-tools';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';

import { CustomEmojiText } from '@/components/CustomEmoji';
import { LoginArea } from '@/components/auth/LoginArea';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAppContext } from '@/hooks/useAppContext';
import { useCustomEmoji } from '@/hooks/useCustomEmoji';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { acceptSocialEvent } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useUploadFile } from '@/hooks/useUploadFile';
import { emojiTagsForText, readCustomEmoji } from '@/lib/customEmoji';
import { articleEmojiText } from '@/lib/social/articleEmoji';
import { safeMediaType } from '@/lib/media/blobs';
import { normalizeRelayUrl, sanitizeUrl } from '@/lib/sanitize';
import {
  type ArticleDraft, draftLibraryRoute, editDraftRoute, emptyDraft, isTabOnlyDraft, newDraftRoute,
  readDraft, removeDraft, storeDraft, watchDrafts,
} from '@/lib/social/articleDrafts';
import { ARTICLE_KIND, articleRoute, parseArticle } from '@/lib/social/articles';

import { t } from '@/lib/i18n';
type Field = 'title' | 'summary' | 'topics' | 'image' | 'body';

const ArticleEditor = lazy(async () => ({ default: (await import('@/components/social/ArticleEditor')).ArticleEditor }));

function BackToReads() {
  return <Button asChild variant="ghost" size="icon" className="rounded-full">
    <Link to="/social/reads" aria-label={t('Back to Reads')}><ArrowLeft /></Link>
  </Button>;
}

const fieldClass = 'focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none';
const coverTypes = 'image/jpeg,image/png,image/gif,image/webp,image/avif,image/bmp';

function ArticleForm({ pubkey, initial }: { pubkey: string; initial: ArticleDraft }) {
  const { config } = useAppContext();
  const { nostr } = useNostr();
  const { mutateAsync } = useNostrPublish();
  const upload = useUploadFile();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [draft, setDraft] = useState(initial);
  const latest = useRef(initial);
  const pack = useCustomEmoji();
  const selectedEmoji = useRef<(typeof pack)[number] | undefined>(undefined);
  const emojiTags = emojiTagsForText([draft.title, draft.summary, draft.body].join('\n'), [...readCustomEmoji(draft.emojiTags ?? []), ...pack]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [coverError, setCoverError] = useState('');
  const [coverPreview, setCoverPreview] = useState('');
  const [bodyPending, setBodyPending] = useState(false);
  const bodyUploading = useRef(false);
  const coverUploading = useRef(false);
  const coverPicker = useRef<HTMLInputElement>(null);
  const publishing = useRef(false);
  const active = useRef(false);
  const writeRelays = config.relayMetadata.relays.filter(relay => relay.write && normalizeRelayUrl(relay.url)).map(relay => relay.url);
  const relayKey = JSON.stringify(writeRelays);
  const activeRelayKey = useRef(relayKey);
  useLayoutEffect(() => {
    active.current = true;
    activeRelayKey.current = relayKey;
    return () => { active.current = false; };
  }, [relayKey]);

  useEffect(() => () => {
    if (coverPreview) URL.revokeObjectURL(coverPreview);
  }, [coverPreview]);

  useEffect(() => watchDrafts(pubkey, () => {
    const current = readDraft(pubkey, initial.identifier);
    if (current) {
      latest.current = current;
      setDraft(current);
    } else if (latest.current.updated && !publishing.current) {
      navigate(draftLibraryRoute, { replace: true });
    }
  }), [pubkey, initial.identifier, navigate]);

  const onBodyUploadPendingChange = useCallback((pending: boolean) => {
    bodyUploading.current = pending;
    setBodyPending(pending);
  }, []);

  const image = sanitizeUrl(draft.image);
  const invalidImage = !!draft.image.trim() && !image;
  const savedInMemory = isTabOnlyDraft(pubkey, draft.identifier);

  function save(next: ArticleDraft) {
    const firstEdit = !latest.current.updated;
    storeDraft(pubkey, next);
    latest.current = next;
    setDraft(next);
    if (firstEdit) navigate(editDraftRoute(next.identifier), { replace: true });
  }

  function edit(field: Field, value: string) {
    if (!active.current || publishing.current) return;
    setError('');
    const next = { ...latest.current, [field]: value, updated: Date.now() };
    const selected = selectedEmoji.current;
    selectedEmoji.current = undefined;
    const definitions = [...(selected ? [selected] : []), ...readCustomEmoji(next.emojiTags ?? []), ...pack];
    next.emojiTags = emojiTagsForText([next.title, next.summary, next.body].join('\n'), definitions);
    save(next);
  }

  async function uploadCover(file: File) {
    if (coverUploading.current || publishing.current) return;
    if (safeMediaType(file.type, 'image') === 'application/octet-stream') {
      setCoverError(t('Choose a JPEG, PNG, GIF, WebP, AVIF, or BMP image.'));
      return;
    }
    coverUploading.current = true;
    setCoverError('');
    try {
      setCoverPreview(URL.createObjectURL(file));
      const tags = await upload.mutateAsync(file);
      const url = sanitizeUrl(tags.find(([name]) => name === 'url')?.[1]);
      if (!url) throw new Error(t('The upload server returned an invalid image URL.'));
      if (active.current) edit('image', url);
    } catch (cause) {
      if (active.current) setCoverError(cause instanceof Error ? cause.message : t('Try uploading the cover again.'));
    } finally {
      coverUploading.current = false;
      if (active.current) setCoverPreview('');
    }
  }

  async function publish() {
    if (publishing.current || coverUploading.current || bodyUploading.current || !draft.body.trim() || invalidImage) return;
    if (!writeRelays.length) {
      setError(t('Enable a write relay in Settings before publishing.'));
      return;
    }
    publishing.current = true;
    setBusy(true);
    setError('');
    const publishedAt = draft.publishedAt ?? Math.floor(Date.now() / 1000);
    const submission = { ...draft, publishedAt, updated: Date.now() };
    save(submission);
    const tags = [['d', draft.identifier], ['published_at', String(publishedAt)]];
    if (draft.title.trim()) tags.push(['title', draft.title.trim()]);
    if (draft.summary.trim()) tags.push(['summary', draft.summary.trim()]);
    tags.push(...emojiTagsForText(articleEmojiText(draft.body, draft.title, draft.summary), readCustomEmoji(emojiTags)));
    if (image) tags.push(['image', image]);
    const topics = new Set(draft.topics.split(',').map(value => value.trim().replace(/^#+/, '').trim().toLowerCase()).filter(Boolean));
    for (const topic of topics) tags.push(['t', topic]);
    try {
      const event = await mutateAsync({ kind: ARTICLE_KIND, content: draft.body, tags });
      const article = parseArticle(event);
      if (!article || event.pubkey !== pubkey || article.identifier !== draft.identifier || !verifyEvent(event)) {
        throw new Error(t('The signer returned an unexpected article. Check the selected account and try again.'));
      }
      if (activeRelayKey.current !== relayKey) throw new Error(t('Your write relays changed. Try publishing again to confirm delivery.'));
      const route = articleRoute(article, writeRelays);
      acceptSocialEvent(nostr, event);
      void queryClient.invalidateQueries({ queryKey: ['social', 'articles'] });
      removeDraft(pubkey, submission);
      if (active.current) navigate(route, { replace: true });
    } catch (cause) {
      if (active.current) setError(cause instanceof Error ? cause.message : t('Could not publish. Try again.'));
    } finally {
      publishing.current = false;
      if (active.current) setBusy(false);
    }
  }

  return (
    <>
      <SocialHeader>
        <div className="flex items-center gap-2 px-2 py-3 sm:px-4">
          <BackToReads />
          <h1 className="min-w-0 flex-1 truncate font-display text-xl font-bold">{t('Write article')}</h1>
          <Button className="rounded-full px-5 font-semibold motion-safe:active:scale-95 motion-reduce:transition-none" disabled={busy || upload.isPending || bodyPending || !draft.body.trim() || invalidImage} onClick={() => void publish()}>
            {busy ? t('Publishing…') : t('Publish')}
          </Button>
        </div>
      </SocialHeader>
      <div className="space-y-5 px-4 py-5 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <UserAvatar pubkey={pubkey} className="size-8" />
          <div className="min-w-0 flex-1">
            <AuthorName pubkey={pubkey} className="block truncate text-sm font-semibold" />
            <p role="status" className="text-xs text-muted-foreground">{savedInMemory ? t('Device storage unavailable. Draft kept in this tab.') : draft.updated ? t('Draft saved on this device') : t('New draft')}</p>
          </div>
          <Button asChild variant="outline" size="sm" className="rounded-full">
            <Link to={draftLibraryRoute}><FolderOpen aria-hidden="true" />{' '}{t('My drafts')}</Link>
          </Button>
        </div>
        {error && <div role="alert" className="rounded-lg border border-destructive/40 px-4 py-3 text-sm wrap-anywhere">
          <p className="font-semibold">{t('Your draft is still here.')}</p><p>{error}</p>
          {!writeRelays.length && <Link to="/settings" className="font-medium underline">{t('Open Settings')}</Link>}
        </div>}
        <fieldset disabled={busy} className="min-w-0 space-y-5">
          <legend className="sr-only">{t('Article draft')}</legend>
          <div className="space-y-2">
            <Label htmlFor="article-title">{t('Title')}</Label>
            <Input id="article-title" autoFocus value={draft.title} onChange={e => edit('title', e.target.value)} dir="auto" placeholder={t('Article title')} className={`${fieldClass} h-14 font-display text-2xl font-bold tracking-tight md:text-3xl`} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="article-summary">{t('Summary')}</Label>
            <Textarea id="article-summary" value={draft.summary} onChange={e => edit('summary', e.target.value)} dir="auto" placeholder={t('A short introduction for readers')} className={fieldClass} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="article-topics">{t('Topics')}</Label>
            <Input id="article-topics" value={draft.topics} onChange={e => edit('topics', e.target.value)} dir="auto" placeholder={t('Separate topics with commas')} className={fieldClass} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="article-image">{t('Cover image URL')}</Label>
            <div className="flex items-center gap-2">
              <Input id="article-image" type="url" value={draft.image} disabled={upload.isPending} onChange={e => { setCoverError(''); edit('image', e.target.value); }} placeholder="https://" aria-invalid={invalidImage} aria-describedby={invalidImage ? 'cover-error' : undefined} className={fieldClass} />
              <Button type="button" variant="outline" disabled={upload.isPending} onClick={() => coverPicker.current?.click()}>
                {upload.isPending ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <ImagePlus aria-hidden="true" />}
                {t('Upload cover')}
              </Button>
              <input ref={coverPicker} type="file" accept={coverTypes} aria-label={t('Choose cover image')} disabled={upload.isPending} hidden onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void uploadCover(file);
              }} />
            </div>
            {invalidImage && <p id="cover-error" className="text-sm text-destructive">{t('Enter an HTTPS image URL or leave this field empty.')}</p>}
            {upload.isPending && <p role="status" className="text-sm text-muted-foreground">{t('Uploading cover…')}</p>}
            {coverError && <p role="alert" className="text-sm text-destructive">{t('Could not upload cover.')} {coverError}</p>}
            {coverPreview
              ? <img src={coverPreview} alt={t('Cover preview')} className="media-contain rounded-xl bg-muted/50" />
              : image && <BlobImage key={image} src={image} alt={t('Cover preview')} className="rounded-xl bg-muted/50 motion-reduce:[&_*]:animate-none" imgClassName="media-contain" />}
          </div>
          <p className="text-sm text-muted-foreground">{t('Draft text stays on this device until you publish. Files you upload go to your selected Blossom servers immediately.')}</p>
          <Suspense fallback={<div role="status" className="min-h-64 rounded-xl border bg-card p-4 text-sm text-muted-foreground">{t('Loading editor…')}</div>}>
            <ArticleEditor key={draft.identifier} value={draft.body} onChange={value => edit('body', value)} disabled={busy} onUploadPendingChange={onBodyUploadPendingChange}
              emojiTags={emojiTags} onPickEmoji={emoji => { selectedEmoji.current = emoji; }}
              previewHeader={<header className="mb-6 space-y-3">
                {image && <BlobImage src={image} alt={t('Article cover')} className="rounded-lg bg-muted/50" imgClassName="media-contain" />}
                <h2 dir="auto" className="font-display text-3xl leading-tight font-bold wrap-anywhere"><CustomEmojiText text={draft.title.trim() || t('Untitled article')} tags={emojiTags} /></h2>
                {draft.summary.trim() && <p dir="auto" className="text-lg text-muted-foreground wrap-anywhere"><CustomEmojiText text={draft.summary} tags={emojiTags} /></p>}
              </header>} />
          </Suspense>
        </fieldset>
      </div>
    </>
  );
}

function NewDraft({ pubkey }: { pubkey: string }) {
  const [identifier] = useState(() => crypto.randomUUID());
  return <Navigate replace to={editDraftRoute(identifier)} state={{ newDraft: identifier, pubkey }} />;
}

export function WriteArticlePage() {
  const { user } = useCurrentUser();
  const [params] = useSearchParams();
  const { state } = useLocation();
  useSeoMeta({ title: t('Write article · nostr.buzz') });
  if (user) {
    const identifier = params.get('draft');
    if (identifier === null) return <NewDraft pubkey={user.pubkey} />;
    const initial = readDraft(user.pubkey, identifier) ?? (
      state?.newDraft === identifier && state?.pubkey === user.pubkey ? emptyDraft(identifier) : undefined
    );
    if (initial) return <ArticleForm key={`${user.pubkey}:${identifier}`} pubkey={user.pubkey} initial={initial} />;
  }
  return (
    <>
      <SocialHeader><div className="flex items-center gap-2 px-2 py-3 sm:px-4"><BackToReads /><h1 className="font-display text-xl font-bold">{t('Write article')}</h1></div></SocialHeader>
      {user ? (
        <FeedEmpty>
          <p className="mb-4">{t('This draft could not be found for this account on this device.')}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button asChild variant="outline" className="rounded-full"><Link to={draftLibraryRoute}>{t('My drafts')}</Link></Button>
            <Button asChild className="rounded-full"><Link to={newDraftRoute}>{t('New draft')}</Link></Button>
          </div>
        </FeedEmpty>
      ) : <FeedEmpty><p className="mb-4">{t('Sign in to write and save article drafts.')}</p><LoginArea /></FeedEmpty>}
    </>
  );
}
