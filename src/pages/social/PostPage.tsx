import type { NostrEvent } from '@nostrify/nostrify';
import { HeaderBack } from '@/components/HeaderBack';
import { useSeoMeta } from '@unhead/react';
import { ExternalLink, MoreVertical, RefreshCw } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ReactNode, Suspense, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';

import { pageScrollSurface } from '@/lib/keptPages';
import { FeedChunk, FeedEmpty } from '@/components/social/FeedList';
import { PostCard, PostSkeleton } from '@/components/social/PostCard';
import { PostComposer } from '@/components/social/PostComposer';
import { SocialHeader } from '@/components/social/SocialLayout';
import { UnknownEvent } from '@/components/social/OpenWith';
import { SpamFold } from '@/components/social/SpamFold';
import { ThreadReplies } from '@/components/social/ThreadReplies';
import { Button } from '@/components/ui/button';
import { useBack } from '@/hooks/useBack';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { usePostStats, useNote, useThread } from '@/hooks/useSocial';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useOutsiders } from '@/hooks/useWebOfTrust';
import { entityOf } from '@/lib/social/appHandlers';
import { ARTICLE_KIND, articleRelayHints, articleRoute, parseArticle } from '@/lib/social/articles';
import { isDrawnKind } from '@/lib/social/drawnKinds';
import { addressOf, isLibraryKind, parseLibraryItem } from '@/lib/social/library';
import { CHAT_CREATE, CHAT_MESSAGE, chatOf, publicChatRoute } from '@/lib/social/publicChats';
import { EMOJI_PACK_KIND, notificationTarget, revisionAddress } from '@/lib/social/notificationTarget';
import { GENERIC_REPOST, REPOST, postRoute, replyInfo } from '@/lib/social/notes';
import { ancestorsOf, FIRST_REPLIES, repliesByParent, replyTree, treeEvents } from '@/lib/social/thread';

import { locale, t, tf } from '@/lib/i18n';
import { lazy } from '@/lib/lazy';

const LibraryRelated = lazy(() => import('@/components/social/library/LibraryRelated'));

/** Longer chains above a post show their first post and the last two until opened. */
const CHAIN_FOLD = 4;

/** How many posts reply to `id`, however deep. */
function countBelow(id: string, byParent: ReadonlyMap<string, readonly NostrEvent[]>): number {
  const seen = new Set([id]);
  const stack = [id];
  while (stack.length) {
    for (const reply of byParent.get(stack.pop()!) ?? []) {
      if (seen.has(reply.id)) continue;
      seen.add(reply.id);
      stack.push(reply.id);
    }
  }
  return seen.size - 1;
}
/** The post page's bar around a state with nothing else on it, so there is always a way back. */
export function PostFrame({ title, children }: { title?: string; children: ReactNode }) {
  const back = useBack('/social');
  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2">
          <HeaderBack onClick={back} />
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{title ?? t('Post')}</h1>
        </div>
      </SocialHeader>
      {children}
    </>
  );
}

/** A post with the conversation above it and its replies nested below. */
export function PostPage({ id, relays = [] }: { id: string; relays?: string[] }) {
  const note = useNote(id, relays);
  const blocked = useBlockedSet();
  // Older notification links identify one signed revision by ID. Open its current coordinate.
  if (note.data?.kind === ARTICLE_KIND) {
    const article = parseArticle(note.data);
    return article ? <Navigate replace to={articleRoute(article, relays)} /> : <PostFrame><FeedEmpty>{t('Article unavailable.')}</FeedEmpty></PostFrame>;
  }
  if (note.data?.kind === EMOJI_PACK_KIND) {
    const pack = note.data;
    if (blocked.has(pack.pubkey)) return <PostFrame><FeedEmpty>{t('You blocked this person.')}</FeedEmpty></PostFrame>;
    const address = pack.id === id && revisionAddress(pack);
    return address
      ? <Navigate replace to={notificationTarget(address, relays).path} />
      : <PostFrame><FeedEmpty>{t('Original unavailable')}</FeedEmpty></PostFrame>;
  }
  const event = note.data;
  // A public chat, or a message in one, opens in its room.
  const room = event?.kind === CHAT_CREATE ? event.id : event?.kind === CHAT_MESSAGE ? chatOf(event) : undefined;
  if (room) return <Navigate replace to={publicChatRoute(room, relays)} />;
  if (event && !isDrawnKind(event.kind)) {
    if (blocked.has(event.pubkey)) return <PostFrame><FeedEmpty>{t('You blocked this person.')}</FeedEmpty></PostFrame>;
    const entity = entityOf(event, articleRelayHints(relays));
    // Kinds with an address have pages by it, if this app has one for them.
    return entity.type === 'naddr' ? <Navigate replace to={`/${entity.code}`} />
      : <PostFrame title={t('Nostr event')}><UnknownEvent event={event} relays={articleRelayHints(relays)} /></PostFrame>;
  }
  return <NoteThread id={id} relays={relays} note={note} />;
}

function NoteThread({ id, relays, note }: { id: string; relays: string[]; note: ReturnType<typeof useNote> }) {
  const back = useBack('/social');
  const event = note.data ?? undefined;
  const repost = event?.kind === REPOST || event?.kind === GENERIC_REPOST;
  const { parentId, rootId } = event && !repost ? replyInfo(event) : {};
  const parent = useNote(parentId, relays);
  // The first post never names itself, so it is asked for on its own.
  const root = useNote(rootId !== parentId ? rootId : undefined, relays);
  const address = event && isLibraryKind(event.kind) ? addressOf(event) : undefined;
  const item = useMemo(() => event && address ? { id: event.id, address } : undefined, [event, address]);
  const thread = useThread(repost ? undefined : event?.id, rootId, relays, address);
  const blocked = useBlockedSet();
  const me = useCurrentUser().user?.pubkey;
  const follows = useFollows(me).data;
  /** How many replies the reader opened under each post. */
  const [shown, setShown] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [wholeChain, setWholeChain] = useState(false);

  const chain = useMemo(() => {
    if (!event || repost) return [];
    const known = new Map(thread.events.map(item => [item.id, item]));
    for (const item of [parent.data, root.data]) if (item) known.set(item.id, item);
    return ancestorsOf(event, known);
  }, [event, repost, thread.events, parent.data, root.data]);
  const folded = !wholeChain && chain.length > CHAIN_FOLD;
  const above = folded ? [chain[0], ...chain.slice(-2)] : chain;
  const skipped = chain.length - above.length;

  // The author's own replies first (a thread they continue), then yours, then people you follow.
  const rank = useMemo(() => {
    const followed = new Set(follows ?? []);
    const tier = (item: NostrEvent) => item.pubkey === event?.pubkey ? 0 : item.pubkey === me ? 1 : followed.has(item.pubkey) ? 2 : 3;
    return (a: NostrEvent, b: NostrEvent) => tier(a) - tier(b) || a.created_at - b.created_at || a.id.localeCompare(b.id);
  }, [follows, event?.pubkey, me]);
  // The spam filter folds away replies by people outside your network (and what answers them).
  // The post's author is never folded away under their own post.
  const repliers = useMemo(() => [...new Set(thread.events.map(item => item.pubkey))].filter(pubkey => pubkey !== event?.pubkey), [thread.events, event?.pubkey]);
  const { outside, checking } = useOutsiders(repliers);
  const [showOutside, setShowOutside] = useState(false);
  const kept = useMemo(() => showOutside || !outside.size ? thread.events : thread.events.filter(item => !outside.has(item.pubkey)), [showOutside, outside, thread.events]);
  const byParent = useMemo(() => repliesByParent(kept, item), [kept, item]);
  const hiddenReplies = useMemo(() => {
    if (!event || !outside.size) return 0;
    const unfiltered = repliesByParent(thread.events, item);
    return countBelow(event.id, unfiltered) - countBelow(event.id, repliesByParent(thread.events.filter(reply => !outside.has(reply.pubkey)), item));
  }, [event, outside, thread.events, item]);
  const replies = useMemo(() => event && !repost ? replyTree(event.id, byParent, shown, rank) : { nodes: [], hidden: 0 }, [event, repost, byParent, shown, rank]);
  const showMore = (id: string) => setShown(current => {
    const next = new Map(current);
    next.set(id, id === event?.id ? (current.get(id) ?? FIRST_REPLIES) + FIRST_REPLIES : Infinity);
    return next;
  });

  const stats = usePostStats([
    ...(event && !repost ? [event.id] : []),
    ...above.map(item => item.id),
    ...treeEvents(replies.nodes).map(reply => reply.id),
  ], true, relays);

  useSeoMeta({ title: repost ? t('Repost · nostr.buzz') : event ? `${(parseLibraryItem(event)?.title ?? event.content).slice(0, 60)} · nostr.buzz` : t('Post · nostr.buzz') });

  // The post it answers can arrive after the post itself. It goes in above, and the page keeps
  // the opened post where the reader already sees it.
  const focus = useRef<HTMLDivElement>(null);
  const focusTop = useRef<number | null>(null);
  const aboveKey = above.map(item => item.id).join() + `:${skipped}`;
  useLayoutEffect(() => {
    const element = focus.current;
    if (!element) return;
    const top = element.getBoundingClientRect().top;
    if (aboveKey !== ':0' && focusTop.current !== null && top - focusTop.current > 1) pageScrollSurface().scrollBy(0, top - focusTop.current);
    focusTop.current = element.getBoundingClientRect().top;
  }, [aboveKey, event?.id]);
  const chainReachesRoot = !rootId || chain[0]?.id === rootId;
  const lookingUp = parent.isLoading || root.isLoading;

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2">
          <HeaderBack onClick={back} />
          <h1 className="font-display text-xl font-bold">{event ? parseLibraryItem(event)?.type ?? t('Post') : t('Post')}</h1>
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
          {rootId && !chainReachesRoot && !lookingUp && (
            <Link to={postRoute({ id: rootId, pubkey: event.pubkey, kind: 1 })} className="block px-4 pt-3 text-sm text-amber-700 hover:underline dark:text-amber-400">
              {t('Show the start of this thread')}
            </Link>
          )}
          {above.map((item, index) => (
            <div key={item.id}>
              <PostCard event={item} stats={stats} threadLine />
              {index === 0 && skipped > 0 && (
                <button type="button" onClick={() => setWholeChain(true)}
                  className="flex w-full items-center gap-3 px-4 pb-3 text-start text-sm font-medium text-amber-700 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring dark:text-amber-400 pointer-coarse:min-h-11">
                  <span aria-hidden="true" className="grid w-10 shrink-0 place-items-center text-muted-foreground"><MoreVertical className="size-5" /></span>
                  {skipped === 1 ? t('Show 1 more post') : tf('Show {n} more posts', { n: new Intl.NumberFormat(locale()).format(skipped) })}
                </button>
              )}
            </div>
          ))}
          {/* The post this one answers is gone (deleted, or on no relay we read): say so, as X does. */}
          {parentId && !lookingUp && chain.at(-1)?.id !== parentId && (
            <p className="mx-4 my-2 rounded-xl border px-3 py-2 text-sm text-muted-foreground">{t('This post is unavailable')}</p>
          )}
          <div ref={focus} className="md:scroll-mt-[calc(3.5rem+env(safe-area-inset-top))]">
            <PostCard event={event} stats={stats} relayHints={relays} variant="focus" />
          </div>
          {isLibraryKind(event.kind) && <Suspense fallback={null}><LibraryRelated key={event.id} event={event} /></Suspense>}
          <PostComposer replyTo={event} className="border-b" />
          {thread.isLoading && !replies.nodes.length
            ? <PostSkeleton />
            : (
              <section aria-label={t('Replies')}>
                <ThreadReplies nodes={replies.nodes} hidden={replies.hidden} parentId={event.id} stats={stats} onMore={showMore} />
                <SpamFold count={hiddenReplies} open={showOutside} checking={checking} onToggle={() => setShowOutside(open => !open)} />
              </section>
            )}
        </>
      )}
    </>
  );
}
