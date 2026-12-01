import { useNostr } from '@nostrify/react';
import { useQueryClient } from '@tanstack/react-query';
import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, Eye, FilePlus2, Pencil } from 'lucide-react';
import { verifyEvent } from 'nostr-tools';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { z } from 'zod';

import { LoginArea } from '@/components/auth/LoginArea';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { ArticleMarkdown } from '@/components/social/ArticleMarkdown';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { acceptSocialEvent } from '@/hooks/useLiveSocialEvents';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { normalizeRelayUrl, sanitizeUrl } from '@/lib/sanitize';
import { ARTICLE_KIND, articleRoute, parseArticle } from '@/lib/social/articles';

const draftSchema = z.object({
  identifier: z.uuid(), title: z.string(), summary: z.string(), topics: z.string(), image: z.string(), body: z.string(),
  updated: z.number(), publishedAt: z.number().int().optional(),
});
type Draft = z.infer<typeof draftSchema>;
type Field = 'title' | 'summary' | 'topics' | 'image' | 'body';
const prefix = (pubkey: string) => `nostr-buzz:article-draft:${pubkey}:`;
const transientDrafts = new Map<string, Draft>();

function emptyDraft(): Draft {
  return { identifier: crypto.randomUUID(), title: '', summary: '', topics: '', image: '', body: '', updated: 0 };
}

function readDrafts(pubkey: string): Draft[] {
  const drafts = new Map<string, Draft>();
  const accountPrefix = prefix(pubkey);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(accountPrefix)) continue;
      try {
        const result = draftSchema.safeParse(JSON.parse(localStorage.getItem(key) ?? 'null'));
        if (result.success && key === accountPrefix + result.data.identifier) drafts.set(key, result.data);
      } catch { /* One damaged draft must not hide the others. */ }
    }
  } catch { /* Storage may be unavailable in this browser. */ }
  for (const [key, draft] of transientDrafts) {
    if (key.startsWith(accountPrefix)) drafts.set(key, draft);
  }
  return [...drafts.values()].sort((a, b) => b.updated - a.updated);
}

function storeDraft(pubkey: string, draft: Draft) {
  const key = prefix(pubkey) + draft.identifier;
  try {
    localStorage.setItem(key, JSON.stringify(draft));
    transientDrafts.delete(key);
  } catch {
    transientDrafts.set(key, draft);
  }
}

function clearPublishedDraft(pubkey: string, draft: Draft) {
  const key = prefix(pubkey) + draft.identifier;
  if (transientDrafts.get(key) === draft) transientDrafts.delete(key);
  // Another tab may have edited this draft while the signer was open.
  try {
    if (localStorage.getItem(key) === JSON.stringify(draft)) localStorage.removeItem(key);
  } catch { /* The acknowledged article is already on its write relays. */ }
}

function BackToReads() {
  return <Button asChild variant="ghost" size="icon" className="rounded-full">
    <Link to="/social/reads" aria-label="Back to Reads"><ArrowLeft /></Link>
  </Button>;
}

const fieldClass = 'focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none';
const modeTransition = 'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-150';

function ArticleEditor({ pubkey }: { pubkey: string }) {
  const { config } = useAppContext();
  const { nostr } = useNostr();
  const { mutateAsync } = useNostrPublish();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [drafts, setDrafts] = useState(() => readDrafts(pubkey));
  const [draft, setDraft] = useState(() => drafts[0] ?? emptyDraft());
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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

  const image = sanitizeUrl(draft.image);
  const invalidImage = !!draft.image.trim() && !image;
  const topics = [...new Set(draft.topics.split(',').map(value => value.trim().replace(/^#+/, '').trim().toLowerCase()).filter(Boolean))];
  const savedInMemory = transientDrafts.has(prefix(pubkey) + draft.identifier);

  function save(next: Draft) {
    storeDraft(pubkey, next);
    setDraft(next);
    setDrafts(previous => [next, ...previous.filter(item => item.identifier !== next.identifier)]);
  }

  function edit(field: Field, value: string) {
    setError('');
    save({ ...draft, [field]: value, updated: Date.now() });
  }

  function select(next: Draft) {
    setDraft(next);
    setPreview(false);
    setError('');
  }

  async function publish() {
    if (publishing.current || !draft.body.trim() || invalidImage) return;
    if (!writeRelays.length) {
      setError('Enable a write relay in Settings before publishing.');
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
    if (image) tags.push(['image', image]);
    for (const topic of topics) tags.push(['t', topic]);
    try {
      const event = await mutateAsync({ kind: ARTICLE_KIND, content: draft.body, tags });
      const article = parseArticle(event);
      if (!article || event.pubkey !== pubkey || article.identifier !== draft.identifier || !verifyEvent(event)) {
        throw new Error('The signer returned an unexpected article. Check the selected account and try again.');
      }
      if (!active.current) return;
      if (activeRelayKey.current !== relayKey) throw new Error('Your write relays changed. Try publishing again to confirm delivery.');
      const route = articleRoute(article, writeRelays);
      acceptSocialEvent(nostr, event);
      void queryClient.invalidateQueries({ queryKey: ['social', 'articles'] });
      clearPublishedDraft(pubkey, submission);
      navigate(route, { replace: true });
    } catch (cause) {
      if (active.current) setError(cause instanceof Error ? cause.message : 'Could not publish. Try again.');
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
          <h1 className="flex-1 font-display text-xl font-bold">Write article</h1>
          <Button className="rounded-full px-5 font-semibold motion-safe:active:scale-95 motion-reduce:transition-none" disabled={busy || !draft.body.trim() || invalidImage} onClick={() => void publish()}>
            {busy ? 'Publishing…' : 'Publish'}
          </Button>
        </div>
      </SocialHeader>
      <div className="space-y-5 px-4 py-5 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <UserAvatar pubkey={pubkey} className="size-8" />
          <div className="min-w-0 flex-1">
            <AuthorName pubkey={pubkey} className="block truncate text-sm font-semibold" />
            <p role="status" className="text-xs text-muted-foreground">{savedInMemory ? 'Device storage unavailable. Draft kept in this tab.' : draft.updated ? 'Draft saved on this device' : 'New draft'}</p>
          </div>
          <Button variant="outline" size="sm" aria-pressed={preview} disabled={busy} className="h-10 rounded-full aria-pressed:bg-muted motion-safe:active:scale-95 motion-reduce:transition-none" onClick={() => setPreview(!preview)}>
            {preview ? <Pencil /> : <Eye />}{preview ? 'Edit' : 'Preview'}
          </Button>
        </div>
          <div className="flex items-center gap-3 border-b pb-4">
            <select aria-label="Saved drafts" disabled={busy} value={draft.identifier} onChange={event => {
              const next = drafts.find(item => item.identifier === event.target.value);
              if (next) select(next);
            }} className="h-10 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring">
              {!draft.updated && <option value={draft.identifier}>New draft</option>}
              {drafts.map(item => <option key={item.identifier} value={item.identifier}>{item.title.trim() || item.body.trim().slice(0, 48) || 'Untitled draft'}</option>)}
            </select>
            <Button variant="ghost" size="sm" disabled={busy || !draft.updated} onClick={() => select(emptyDraft())}><FilePlus2 /> New draft</Button>
          </div>
        {error && <div role="alert" className="rounded-lg border border-destructive/40 px-4 py-3 text-sm wrap-anywhere">
          <p className="font-semibold">Your draft is still here.</p><p>{error}</p>
          {!writeRelays.length && <Link to="/settings" className="font-medium underline">Open Settings</Link>}
        </div>}
        {preview ? (
          <section aria-label="Article preview" className={`min-w-0 space-y-4 wrap-anywhere ${modeTransition}`}>
            {image && <BlobImage src={image} className="aspect-video rounded-xl motion-reduce:[&_*]:animate-none" />}
            <h2 dir="auto" className="font-display text-4xl leading-tight font-bold tracking-tight text-balance">{draft.title.trim() || 'Untitled article'}</h2>
            {draft.summary.trim() && <p dir="auto" className="text-lg text-muted-foreground">{draft.summary}</p>}
            {!!topics.length && <div className="flex flex-wrap gap-2">{topics.map(topic => <span key={topic} dir="auto" className="max-w-full rounded-full bg-muted px-2 py-1 text-xs">#{topic}</span>)}</div>}
            {draft.body.trim() ? <ArticleMarkdown content={draft.body} /> : <p className="text-muted-foreground">Add article text to preview it here.</p>}
          </section>
        ) : (
          <fieldset disabled={busy} className={`min-w-0 space-y-5 ${modeTransition}`}>
            <legend className="sr-only">Article draft</legend>
            <div className="space-y-2">
              <Label htmlFor="article-title">Title</Label>
              <Input id="article-title" value={draft.title} onChange={e => edit('title', e.target.value)} dir="auto" placeholder="Article title" className={`${fieldClass} h-14 font-display text-2xl font-bold tracking-tight md:text-3xl`} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="article-summary">Summary</Label>
              <Textarea id="article-summary" value={draft.summary} onChange={e => edit('summary', e.target.value)} dir="auto" placeholder="A short introduction for readers" className={fieldClass} />
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div className="min-w-0 space-y-2">
                <Label htmlFor="article-topics">Topics</Label>
              <Input id="article-topics" value={draft.topics} onChange={e => edit('topics', e.target.value)} dir="auto" placeholder="Separate topics with commas" className={fieldClass} />
              </div>
              <div className="min-w-0 space-y-2">
                <Label htmlFor="article-image">Cover image URL</Label>
              <Input id="article-image" type="url" value={draft.image} onChange={e => edit('image', e.target.value)} placeholder="https://" aria-invalid={invalidImage} aria-describedby={invalidImage ? 'cover-error' : undefined} className={fieldClass} />
              {invalidImage && <p id="cover-error" className="text-sm text-destructive">Enter an HTTPS image URL or leave this field empty.</p>}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="article-body">Article text <span className="font-normal text-muted-foreground">Markdown</span></Label>
              <Textarea id="article-body" required value={draft.body} onChange={e => edit('body', e.target.value)} dir="auto" placeholder="Write your article…" className={`${fieldClass} min-h-64 text-lg leading-relaxed md:text-lg`} />
            </div>
          </fieldset>
        )}
      </div>
    </>
  );
}

export function WriteArticlePage() {
  const { user } = useCurrentUser();
  useSeoMeta({ title: 'Write article · nostr.buzz' });
  if (user) return <ArticleEditor key={user.pubkey} pubkey={user.pubkey} />;
  return (
    <>
      <SocialHeader><div className="flex items-center gap-2 px-2 py-3 sm:px-4"><BackToReads /><h1 className="font-display text-xl font-bold">Write article</h1></div></SocialHeader>
      <FeedEmpty><p className="mb-4">Sign in to write and save article drafts.</p><LoginArea /></FeedEmpty>
    </>
  );
}
