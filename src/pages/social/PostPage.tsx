import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, ExternalLink, RefreshCw } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useLayoutEffect, useRef } from 'react';
import { Link, Navigate } from 'react-router-dom';

import { FeedChunk, FeedEmpty } from '@/components/social/FeedList';
import { PostCard, PostSkeleton } from '@/components/social/PostCard';
import { PostComposer } from '@/components/social/PostComposer';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { useBack } from '@/hooks/useBack';
import { usePostStats, useNote, useReplies } from '@/hooks/useSocial';
import { useBlockedSet } from '@/hooks/useBlockList';
import { ARTICLE_KIND, articleRoute, parseArticle } from '@/lib/social/articles';
import { EMOJI_PACK_KIND, notificationTarget, revisionAddress } from '@/lib/social/notificationTarget';
import { GENERIC_REPOST, REPOST, postRoute, replyInfo } from '@/lib/social/notes';

import { t } from '@/lib/i18n';
/** A post with the post it answers above it and its replies below (like X). */
export function PostPage({ id, relays = [] }: { id: string; relays?: string[] }) {
  const note = useNote(id, relays);
  const blocked = useBlockedSet();
  // Older notification links identify one signed revision by ID. Open its current coordinate.
  if (note.data?.kind === ARTICLE_KIND) {
    const article = parseArticle(note.data);
    return article ? <Navigate replace to={articleRoute(article, relays)} /> : <FeedEmpty>{t('Article unavailable.')}</FeedEmpty>;
  }
  if (note.data?.kind === EMOJI_PACK_KIND) {
    const pack = note.data;
    if (blocked.has(pack.pubkey)) return <FeedEmpty>{t('You blocked this person.')}</FeedEmpty>;
    const address = pack.id === id && revisionAddress(pack);
    return address
      ? <Navigate replace to={notificationTarget(address, relays).path} />
      : <FeedEmpty>{t('Original unavailable')}</FeedEmpty>;
  }
  return <NoteThread id={id} relays={relays} note={note} />;
}

function NoteThread({ id, relays, note }: { id: string; relays: string[]; note: ReturnType<typeof useNote> }) {
  const back = useBack('/social');
  const event = note.data ?? undefined;
  const repost = event?.kind === REPOST || event?.kind === GENERIC_REPOST;
  const { parentId, rootId } = event && !repost ? replyInfo(event) : {};
  const parent = useNote(parentId, relays);
  const replies = useReplies(repost ? undefined : event?.id, relays);
  const blocked = useBlockedSet();
  const stats = usePostStats([...(event && !repost ? [event.id] : []), ...(parent.data ? [parent.data.id] : []), ...replies.events.map((reply) => reply.id)], true, relays);

  useSeoMeta({ title: repost ? t('Repost · nostr.buzz') : event ? `${event.content.slice(0, 60)} · nostr.buzz` : t('Post · nostr.buzz') });

  // The post it answers can arrive after the post itself. It goes in above, and the page keeps
  // the opened post where the reader already sees it.
  const focus = useRef<HTMLDivElement>(null);
  const focusTop = useRef<number | null>(null);
  const parentShown = !!parent.data && !blocked.has(parent.data.pubkey);
  useLayoutEffect(() => {
    const element = focus.current;
    if (!element) return;
    const top = element.getBoundingClientRect().top;
    if (parentShown && focusTop.current !== null && top - focusTop.current > 1) window.scrollBy(0, top - focusTop.current);
    focusTop.current = element.getBoundingClientRect().top;
  }, [parentShown, event?.id]);

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2">
          <Button variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Back')} onClick={back}>
            <ArrowLeft className="size-5" />
          </Button>
          <h1 className="font-display text-xl font-bold">{t('Post')}</h1>
        </div>
      </SocialHeader>

      {note.isLoading ? (
        <PostSkeleton />
      ) : !event ? (
        <FeedEmpty>
          <p>{t('This post wasn\'t found on your relays.')}</p>
          <Button variant="outline" className="mt-4 me-2 rounded-full" disabled={note.isFetching} onClick={() => void note.refetch()}>
            <RefreshCw className={note.isFetching ? 'motion-safe:animate-spin' : undefined} /> {t('Try again')}
          </Button>
          <Button asChild variant="outline" className="mt-4 rounded-full">
            <a href={`https://njump.me/${nip19.noteEncode(id)}`} target="_blank" rel="noopener noreferrer">
              <ExternalLink /> {t('Try njump.me')}
            </a>
          </Button>
        </FeedEmpty>
      ) : blocked.has(event.pubkey) ? (
        <FeedEmpty>{t('You blocked this person.')}</FeedEmpty>
      ) : repost ? (
        <FeedChunk events={[event]} />
      ) : (
        <>
          {rootId && rootId !== parentId && (
            <Link to={postRoute({ id: rootId, pubkey: event.pubkey, kind: 1 })} className="block px-4 pt-3 text-sm text-amber-700 hover:underline dark:text-amber-400">
              {t('Show the start of this thread')}
            </Link>
          )}
          {parent.data && <PostCard event={parent.data} stats={stats} threadLine />}
          <div ref={focus} className="scroll-mt-[calc(3.5rem+env(safe-area-inset-top))]">
            <PostCard event={event} stats={stats} relayHints={relays} variant="focus" />
          </div>
          <PostComposer replyTo={event} className="border-b" />
          {replies.isLoading && !replies.events.length ? <PostSkeleton /> : replies.events.map((reply) => <PostCard key={reply.id} event={reply} stats={stats} />)}
        </>
      )}
    </>
  );
}
