import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Link, Navigate, useNavigate } from 'react-router-dom';

import { FeedEmpty } from '@/components/social/FeedList';
import { PostCard, PostSkeleton } from '@/components/social/PostCard';
import { PostComposer } from '@/components/social/PostComposer';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { usePostStats, useNote, useReplies } from '@/hooks/useSocial';
import { useBlockedSet } from '@/hooks/useBlockList';
import { ARTICLE_KIND, articleRoute, parseArticle } from '@/lib/social/articles';
import { postRoute, replyInfo } from '@/lib/social/notes';

/** A post with the post it answers above it and its replies below (like X). */
export function PostPage({ id, relays = [] }: { id: string; relays?: string[] }) {
  const note = useNote(id, relays, true);
  // Older notification links identify one signed revision by ID. Open its current coordinate.
  if (note.data?.kind === ARTICLE_KIND) {
    const article = parseArticle(note.data);
    return article ? <Navigate replace to={articleRoute(article, relays)} /> : <FeedEmpty>Article unavailable.</FeedEmpty>;
  }
  return <NoteThread id={id} relays={relays} note={note} />;
}

function NoteThread({ id, relays, note }: { id: string; relays: string[]; note: ReturnType<typeof useNote> }) {
  const navigate = useNavigate();
  const event = note.data ?? undefined;
  const { parentId, rootId } = event ? replyInfo(event) : {};
  const parent = useNote(parentId, relays, true);
  const replies = useReplies(event?.id, relays);
  const blocked = useBlockedSet();
  const stats = usePostStats([...(event ? [event.id] : []), ...(parent.data ? [parent.data.id] : []), ...replies.events.map((reply) => reply.id)], true, relays);

  useSeoMeta({ title: event ? `${event.content.slice(0, 60)} · nostr.buzz` : 'Post · nostr.buzz' });

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/social'));

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-6 px-2">
          <Button variant="ghost" size="icon" className="rounded-full" aria-label="Back" onClick={back}>
            <ArrowLeft className="size-5" />
          </Button>
          <h1 className="font-display text-xl font-bold">Post</h1>
        </div>
      </SocialHeader>

      {note.isLoading ? (
        <PostSkeleton />
      ) : !event ? (
        <FeedEmpty>
          <p>This post wasn't found on your relays.</p>
          <Button asChild variant="outline" className="mt-4 rounded-full">
            <a href={`https://njump.me/${nip19.noteEncode(id)}`} target="_blank" rel="noopener noreferrer">
              <ExternalLink /> Try njump.me
            </a>
          </Button>
        </FeedEmpty>
      ) : blocked.has(event.pubkey) ? (
        <FeedEmpty>You blocked this person.</FeedEmpty>
      ) : (
        <>
          {rootId && rootId !== parentId && (
            <Link to={postRoute({ id: rootId, pubkey: event.pubkey, kind: 1 })} className="block px-4 pt-3 text-sm text-amber-700 hover:underline dark:text-amber-400">
              Show the start of this thread
            </Link>
          )}
          {parent.data && <PostCard event={parent.data} stats={stats} threadLine />}
          <PostCard event={event} stats={stats} variant="focus" />
          <PostComposer replyTo={event} className="border-b" />
          {replies.isLoading && !replies.events.length ? <PostSkeleton /> : replies.events.map((reply) => <PostCard key={reply.id} event={reply} stats={stats} />)}
        </>
      )}
    </>
  );
}
