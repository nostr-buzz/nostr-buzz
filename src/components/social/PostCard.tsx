import type { NostrEvent } from '@nostrify/nostrify';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Bell, BellRing, Copy, Heart, Link2, MessageCircle, MessageSquare, MoreHorizontal, Quote, Repeat2, Share, Trash2, UsersRound } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type MouseEvent, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { BlockDialog } from '@/components/chat/BlockControls';
import { MessageText, type QuoteRef } from '@/components/chat/MessageText';
import { SendToChatDialog } from '@/components/chat/SendToChatDialog';
import { AuthorName, ProfileEmojiText, UserAvatar } from '@/components/chat/UserAvatar';
import { ComposeDialog } from '@/components/social/PostComposer';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { SocialChatMenuItems } from '@/components/social/SocialChatMenuItems';
import { AddReactionButton, SocialReactions } from '@/components/social/SocialReactions';
import { StoryAvatar } from '@/components/social/StoryAvatar';
import { DeletePostDialog } from '@/components/social/DeletePostDialog';
import { BookmarkMenuItem } from '@/components/social/Lists';
import { ZapActivity } from '@/components/social/ZapActivity';
import { ZapButton } from '@/components/social/ZapButton';
import { ZapDialog } from '@/components/social/ZapDialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthor } from '@/hooks/useAuthor';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useNip05Verified } from '@/hooks/useNip05';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { noteQueryKey, type PostStats, usePostStats, useNote, useSocialRelays, useSocialActions } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { useVisibleReactionReads } from '@/hooks/useVisibleReactionReads';
import { signedProfileUrl } from '@/hooks/useZapIssuers';
import { conversationRoute } from '@/lib/dm/conversation';
import { uniqueRelays } from '@/lib/dm/relays';
import { articleRelayHints } from '@/lib/social/articles';
import { displayName, prettyNip05 } from '@/lib/format';
import { compactCount, contentWarning, isReply, NOTE, postRoute, shareUrl } from '@/lib/social/notes';
import { POLL } from '@/lib/social/polls';
import { ZAP_GOAL } from '@/lib/social/goals';
import { mediaPostText, VIDEO_KINDS } from '@/lib/social/media';
import { PollView } from '@/components/social/Poll';
import { GoalView } from '@/components/social/Goal';
import { PostTranslation } from '@/components/social/PostTranslation';
import { useCommunity } from '@/hooks/useCommunities';
import { communityRoute, parseCommunityAddress, postCommunity } from '@/lib/social/communities';
import { cn } from '@/lib/utils';
import { parseDim, type MediaSize } from '@/lib/media/dimensions';
import { sanitizeUrl } from '@/lib/sanitize';
import { hasZapSplits } from '@/lib/social/zapSplits';
import { canZap, fetchLnurlPay } from '@/lib/zap';
import { zapTier } from '@/lib/zapTiers';

import { t, tf } from '@/lib/i18n';
import { useReminder } from '@/lib/reminders';
import { formatPostTime } from '@/lib/social/postQueue';
import { RemindMeDialog } from '@/components/RemindMeDialog';
interface PostMedia {
  images: ReadonlySet<string>;
  videos: ReadonlySet<string>;
  /** A video's cover picture (imeta `image`). */
  posters: ReadonlyMap<string, string>;
  /** Pixel sizes (imeta `dim`), so photos and videos get their box before they load. */
  sizes: ReadonlyMap<string, MediaSize>;
  /** What photos show (imeta `alt`). */
  alts: ReadonlyMap<string, string>;
}

/** Media links of a post, from its NIP-92 imeta tags (Blossom URLs often have no file extension). */
function imetaMedia(event: NostrEvent): PostMedia {
  const images = new Set<string>();
  const videos = new Set<string>();
  const posters = new Map<string, string>();
  const sizes = new Map<string, MediaSize>();
  const alts = new Map<string, string>();
  for (const tag of event.tags) {
    if (tag[0] !== 'imeta') continue;
    const fields = new Map(tag.slice(1).map((field) => [field.slice(0, field.indexOf(' ')), field.slice(field.indexOf(' ') + 1)]));
    const url = fields.get('url');
    const mime = fields.get('m');
    if (!url) continue;
    const size = parseDim(fields.get('dim'));
    if (size) sizes.set(url, size);
    const alt = fields.get('alt')?.trim();
    if (alt) alts.set(url, alt.slice(0, 2000));
    // A video post's media is video even when its type is left out.
    if (mime?.startsWith('video/') || (!mime && VIDEO_KINDS.includes(event.kind))) {
      videos.add(url);
      const poster = sanitizeUrl(fields.get('image'));
      if (poster) posters.set(url, poster);
    } else if (!mime || mime.startsWith('image/')) images.add(url);
  }
  return { images, videos, posters, sizes, alts };
}

/** Clicks on links, buttons and menus inside a card must not also open the post. */
function isInteractive(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('a, button, video, audio, [role="menuitem"], [role="dialog"], input, textarea');
}

export function PostSkeleton() {
  return (
    <div className="flex gap-3 border-b px-4 py-3">
      <Skeleton className="size-10 shrink-0 rounded-full" />
      <div className="flex-1 space-y-2 pt-1">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
      </div>
    </div>
  );
}

interface PostCardProps {
  event: NostrEvent;
  stats?: ReturnType<typeof usePostStats>;
  /** "focus": the main post of a thread page (larger, not clickable). */
  variant?: 'feed' | 'focus';
  /** Draw a line down from the avatar to the next post (thread context). */
  threadLine?: boolean;
  relayHints?: string[];
  /** Leave out the community a post was made in (on that community's own page). */
  hideCommunity?: boolean;
}

export function PostCard(props: PostCardProps) {
  const blocked = useIsBlocked(props.event.pubkey);
  if (blocked) return null;
  return props.stats
    ? <PostContent key={props.event.id} {...props} stats={props.stats} />
    : <StandalonePost key={props.event.id} {...props} />;
}

function StandalonePost(props: PostCardProps) {
  const stats = usePostStats([props.event.id]);
  return <PostContent {...props} stats={stats} />;
}

/** The community a post was made in, linked to its page. */
function CommunityTag({ address }: { address: string }) {
  const part = parseCommunityAddress(address);
  const { data } = useCommunity(part?.pubkey, part?.d);
  if (!part) return null;
  return (
    <p className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
      <UsersRound aria-hidden="true" className="size-3.5 shrink-0" />
      <Link to={communityRoute(data ?? { pubkey: part.pubkey, d: part.d, relays: [] })} dir="auto"
        className="min-w-0 truncate font-medium text-amber-700 hover:underline dark:text-amber-400">
        {data?.name ?? part.d}
      </Link>
    </p>
  );
}

function PostContent({ event, stats, variant = 'feed', threadLine, relayHints = [], hideCommunity }: PostCardProps & { stats: ReturnType<typeof usePostStats> }) {
  const navigate = useNavigate();
  const author = useAuthor(event.pubkey);
  const client = useQueryClient();
  const relays = useSocialRelays();
  const { forPost, needsExternalIssuer } = stats;
  const profile = author.data?.event;
  const descriptorUrl = useMemo(() => needsExternalIssuer(event) ? signedProfileUrl(profile, event.pubkey) : undefined,
    [profile, event, needsExternalIssuer]);
  const { data: descriptor } = useQuery({
    queryKey: ['lnurl-pay', descriptorUrl],
    queryFn: descriptorUrl ? ({ signal }) => fetchLnurlPay(descriptorUrl, AbortSignal.any([signal, AbortSignal.timeout(6000)])) : skipToken,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const issuer = descriptorUrl && descriptor?.allowsNostr ? descriptor.nostrPubkey : undefined;
  const postStats = useMemo(() => forPost(event, issuer), [forPost, event, issuer]);
  const metadata = author.data?.metadata;
  const verified = useNip05Verified(metadata?.nip05, event.pubkey);
  const npub = nip19.npubEncode(event.pubkey);
  const media = useMemo(() => imetaMedia(event), [event]);
  // Photo and video posts (NIP-68, NIP-71) keep their media in tags, not in the text.
  const mediaPost = useMemo(() => mediaPostText(event), [event]);
  const warning = contentWarning(event);
  const [revealed, setRevealed] = useState(false);
  const replyTo = isReply(event) ? event.tags.find(([name]) => name === 'p')?.[1] : undefined;
  const community = postCommunity(event);
  const focus = variant === 'focus';

  const hints = articleRelayHints(relayHints);
  const path = postRoute(event, hints);
  const seed = () => client.setQueryData(noteQueryKey(event.id, uniqueRelays([...hints, ...relays])), event);
  const open = (clickEvent: MouseEvent) => {
    if (focus || !clickEvent.currentTarget.contains(clickEvent.target as Node) || isInteractive(clickEvent.target) || window.getSelection()?.toString()) return;
    seed();
    navigate(path);
  };

  return (
    <article
      onClick={open}
      data-scroll-anchor={event.id}
      className={cn('relative border-b transition-colors', !focus && 'cursor-pointer hover:bg-accent/30', threadLine && 'border-b-0')}
    >
      {/* The card's click is mouse only. This link is the same action for keyboards and screen readers. */}
      {!focus && (
        <Link
          to={path}
          onClick={seed}
          aria-label={tf('Open post by {name}', { name: displayName(event.pubkey, metadata) })}
          className="pointer-events-none absolute inset-0 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
        />
      )}
      <div className="flex gap-3 px-4 py-3">
        <div className="flex shrink-0 flex-col items-center">
          <StoryAvatar pubkey={event.pubkey} metadata={metadata} emojiTags={author.data?.event?.tags} className={focus ? 'size-12' : 'size-10'} />
          {threadLine && <span className="mt-1 w-0.5 flex-1 rounded-full bg-border" aria-hidden="true" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1 text-[15px] leading-5">
            {/* The name keeps its room; the address gives way first. */}
            <Link to={`/${npub}`} className="min-w-0 shrink truncate font-bold hover:underline" dir="auto">
              <ProfileEmojiText text={displayName(event.pubkey, metadata)} tags={author.data?.event?.tags ?? []} />
            </Link>
            {verified && metadata?.nip05 && (
              <span className="min-w-0 shrink-[4] truncate text-muted-foreground" dir="ltr">{prettyNip05(metadata.nip05)}</span>
            )}
            {!focus && (
              <>
                <span className="shrink-0 text-muted-foreground" aria-hidden="true">
                  ·
                </span>
                <RelativeTime seconds={event.created_at} short className="shrink-0 text-muted-foreground hover:underline" />
              </>
            )}
            <PostMenu event={event} relayHints={relayHints} className="ms-auto shrink-0" />
          </div>

          {!hideCommunity && community && <CommunityTag address={community} />}
          {replyTo && (
            <p className="text-sm text-muted-foreground">
              {t('Replying to')}{' '}
              <Link to={`/${nip19.npubEncode(replyTo)}`} className="text-amber-700 hover:underline dark:text-amber-400">
                @<AuthorName pubkey={replyTo} />
              </Link>
            </p>
          )}

          {warning && !revealed ? (
            <button
              type="button"
              onClick={() => setRevealed(true)}
              className="mt-2 w-full rounded-xl border border-dashed px-4 py-3 text-start text-sm text-muted-foreground hover:bg-accent/50"
            >
              <span className="font-semibold text-foreground">{warning}</span> {t('· Show')}
            </button>
          ) : (
            <>
            {mediaPost?.title && <p dir="auto" className={cn('mt-0.5 font-semibold break-words', focus ? 'text-xl' : 'text-base')}>{mediaPost.title}</p>}
            <MessageText
              content={mediaPost?.text ?? event.content} emojiTags={event.tags}
              imageUrls={media.images}
              videoUrls={media.videos}
              posters={media.posters}
              mediaSizes={media.sizes}
              mediaAlts={media.alts}
              hashtags
              renderQuote={(quote) => <QuoteCard quote={quote} />}
              className={cn('mt-0.5 leading-normal', focus ? 'text-lg' : 'text-[15px]')}
            />
            </>
          )}
          {(!warning || revealed) && <PostTranslation text={event.content} />}
          {event.kind === POLL && (!warning || revealed) && <PollView event={event} />}
          {event.kind === ZAP_GOAL && (!warning || revealed) && <GoalView event={event} live={focus} />}

          {focus && (
            <p className="mt-3 border-b pb-3 text-sm text-muted-foreground">
              <RelativeTime seconds={event.created_at} />
            </p>
          )}

          <PostActions event={event} path={path} stats={postStats} canZapAuthor={canZap(metadata) || hasZapSplits(event)} />
          {postStats.zaps.length > 0 && <ZapActivity zaps={postStats.zaps} focus={focus} />}
        </div>
      </div>
    </article>
  );
}

function PostActions({ event, path, stats, canZapAuthor }: { event: NostrEvent; path: string; stats: PostStats; canZapAuthor: boolean }) {
  const { user } = useCurrentUser();
  const likeRef = useVisibleReactionReads<HTMLButtonElement>(user?.pubkey === event.pubkey ? event.pubkey : undefined, stats.incomingLikeIds);
  const actions = useSocialActions();
  const { toast } = useToast();
  // Shown at once, before relays report the new like or repost.
  const [liked, setLiked] = useState<boolean | undefined>(undefined);
  const [reposted, setReposted] = useState(false);
  const [dialog, setDialog] = useState<'reply' | 'quote' | 'zap' | null>(null);
  /** The amount the zap window opens with (a held zap button without a wallet). */
  const [zapSats, setZapSats] = useState<number>();
  const [forward, setForward] = useState<{ reference: string; viewer: string }>();

  const isLiked = liked ?? !!stats.myLike;
  const likes = stats.likes + (liked === true && !stats.myLike ? 1 : 0) - (liked === false && stats.myLike ? 1 : 0);
  const [removing, setRemoving] = useState<NostrEvent[]>();
  const isReposted = reposted || stats.myReposts.length > 0;
  const reposts = stats.reposts + (reposted && !stats.myReposts.length ? 1 : 0);
  const zapped = !!user && stats.zaps.some(zap => zap.verified && !zap.anonymous && zap.actor === user.pubkey);

  const fail = (title: string) => (error: unknown) =>
    toast({ title, description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
  const needLogin = () => {
    if (user) return false;
    toast({ title: t('Join to like, reply and repost') });
    return true;
  };

  const toggleLike = async () => {
    if (needLogin() || liked !== undefined) return;
    setLiked(!stats.myLike);
    try {
      if (stats.myLike) await actions.unlike(stats.myLike);
      else await actions.like(event);
    } catch (error) {
      fail(stats.myLike ? t('Could not unlike') : t('Could not like'))(error);
    } finally {
      setLiked(undefined);
    }
  };

  const repost = () => {
    if (needLogin() || isReposted) return;
    setReposted(true);
    void actions.repost(event, stats.lastRepostAt).catch(fail(t('Could not repost'))).finally(() => setReposted(false));
  };

  const share = async (native: boolean) => {
    const url = shareUrl(event);
    try {
      if (native) await navigator.share({ url });
      else {
        await navigator.clipboard.writeText(url);
        toast({ title: t('Link copied') });
      }
    } catch {
      // Share sheet closed.
    }
  };

  // Five equal columns and Share at the end: every icon starts its column, so the six are evenly
  // spaced across the post whatever the counts, and line up from post to post. On touch screens
  // the tap area grows around each button without moving anything.
  const button = 'relative flex h-9 items-center gap-1 justify-self-start rounded-full px-2 text-sm text-muted-foreground tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5';
  const count = (n: number) => <span className="min-w-[2ch] text-start">{n > 0 ? compactCount(n) : ''}</span>;

  return (
    <>
    <div role="group" aria-label={t('Post actions')} className="mt-1.5 -mx-2 grid grid-cols-[repeat(5,minmax(0,1fr))_auto] items-center">
      <button type="button" aria-label={tf('Reply ({n})', { n: stats.replies })} className={cn(button, 'hover:bg-sky-500/10 hover:text-sky-600 dark:hover:text-sky-400')} onClick={() => !needLogin() && setDialog('reply')}>
        <MessageCircle className="size-[18px] shrink-0" />
        {count(stats.replies)}
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={tf('Repost ({n})', { n: reposts })}
            className={cn(button, 'hover:bg-emerald-500/10 hover:text-emerald-600 dark:hover:text-emerald-400', isReposted && 'text-emerald-600 dark:text-emerald-400')}
          >
            <Repeat2 className="size-[18px] shrink-0" />
            {count(reposts)}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => stats.myReposts.length ? setRemoving(stats.myReposts) : repost()} disabled={reposted}>
            <Repeat2 /> {stats.myReposts.length ? t('Undo repost') : t('Repost')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => !needLogin() && setDialog('quote')}>
            <Quote /> {t('Quote')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <button ref={likeRef} type="button" aria-label={tf('Like ({n})', { n: likes })} aria-pressed={isLiked} disabled={liked !== undefined} className={cn(button, 'hover:bg-pink-500/10 hover:text-pink-600 dark:hover:text-pink-400', isLiked && 'text-pink-600 dark:text-pink-400')} onClick={toggleLike}>
        <Heart className={cn('size-[18px] shrink-0 motion-safe:transition-transform', isLiked && 'fill-current motion-safe:scale-110')} />
        {count(likes)}
      </button>

      <AddReactionButton events={stats.reactions} viewer={user?.pubkey} onSend={(token, tags) => actions.react(event, token, tags)} onRemove={actions.removeReactions}
        onNeedLogin={needLogin} className={cn(button, 'hover:bg-amber-500/10 hover:text-amber-600 dark:hover:text-amber-400')} />

      <ZapButton
        event={event}
        disabled={!canZapAuthor}
        zapped={zapped}
        className={cn(button, 'hover:bg-amber-500/10 hover:text-amber-600 disabled:opacity-40 dark:hover:text-amber-400')}
        needLogin={needLogin}
        onOpen={(sats) => {
          setZapSats(sats);
          setDialog('zap');
        }}
      />

      {event.kind === NOTE || event.kind === POLL || event.kind === ZAP_GOAL ? <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={t('Share')} className={cn(button, 'hover:bg-sky-500/10 hover:text-sky-600 dark:hover:text-sky-400')}>
            <Share className="size-[18px]" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {typeof navigator.share === 'function' && <DropdownMenuItem onSelect={() => void share(true)}><Share />{t('Share')}</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => void share(false)}><Copy />{t('Copy link')}</DropdownMenuItem>
          {user && <SocialChatMenuItems event={event} path={path} viewer={user.pubkey}
            onSend={reference => setForward({ reference, viewer: user.pubkey })} />}
        </DropdownMenuContent>
      </DropdownMenu> : <button type="button" aria-label={t('Share')} className={cn(button, 'hover:bg-sky-500/10 hover:text-sky-600 dark:hover:text-sky-400')}
        onClick={() => void share(typeof navigator.share === 'function' && !!window.matchMedia?.('(pointer: coarse)').matches)}>
        <Share className="size-[18px]" />
      </button>}
    </div>
      {forward && forward.viewer === user?.pubkey && <SendToChatDialog text={forward.reference} onClose={() => setForward(undefined)} />}

      {removing && <DeletePostDialog targets={removing} onClose={() => setRemoving(undefined)} />}
      {(dialog === 'reply' || dialog === 'quote') && (
        <ComposeDialog
          open
          onOpenChange={(value) => !value && setDialog(null)}
          {...(dialog === 'reply' ? { replyTo: event } : { quote: event })}
        />
      )}
      {dialog === 'zap' && <ZapDialog pubkey={event.pubkey} event={event} initialSats={zapSats} initialMessage={zapSats ? zapTier(zapSats)?.message : undefined} open onOpenChange={(value) => !value && setDialog(null)} />}
      <SocialReactions events={stats.reactions} viewer={user?.pubkey} targetAuthor={event.pubkey} onSend={(token, tags) => actions.react(event, token, tags)} onRemove={actions.removeReactions} />
    </>
  );
}

function PostMenu({ event, relayHints, className }: { event: NostrEvent; relayHints: string[]; className?: string }) {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reminding, setReminding] = useState(false);
  const reminder = useReminder(user?.pubkey, event.id);
  const mine = user?.pubkey === event.pubkey;

  const copy = async (value: string, copied: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: copied });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('Post options')}
            className={cn('-my-1 flex items-center justify-center rounded-full p-1.5 text-muted-foreground hover:bg-sky-500/10 hover:text-sky-500 pointer-coarse:-my-2.5 pointer-coarse:-me-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11', className)}
          >
            <MoreHorizontal className="size-[18px]" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem onSelect={() => void copy(event.content, t('Text copied'))}>
            <Copy /> {t('Copy text')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copy(shareUrl(event), t('Link copied'))}>
            <Link2 /> {t('Copy link')}
          </DropdownMenuItem>
          {user && (event.kind === NOTE || event.kind === POLL) && <BookmarkMenuItem event={event} />}
          {user && (
            <DropdownMenuItem onSelect={() => setReminding(true)}>
              {reminder ? <BellRing /> : <Bell />} {reminder ? tf('Reminder {when}', { when: formatPostTime(reminder.at) }) : t('Remind me')}
            </DropdownMenuItem>
          )}
          {user && !mine && (
            <DropdownMenuItem onSelect={() => navigate(conversationRoute(event.pubkey))}>
              <MessageSquare /> {t('Message')}
            </DropdownMenuItem>
          )}
          {user && (
            <>
              <DropdownMenuSeparator />
              {mine ? (
                <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
                  <Trash2 /> {t('Delete post')}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem variant="destructive" onSelect={() => setConfirmBlock(true)}>
                  <Ban /> {t('Block')}
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {confirmDelete && <DeletePostDialog targets={[event]} relayHints={relayHints} onClose={() => setConfirmDelete(false)} />}
      {reminding && user && (
        <RemindMeDialog owner={user.pubkey} target={event.id} body={event.content} url={postRoute(event)}
          onClose={() => setReminding(false)} />
      )}
      {user && !mine && <BlockDialog pubkey={event.pubkey} open={confirmBlock} onOpenChange={setConfirmBlock} />}
    </>
  );
}

/** A post quoted inside another (nostr:note / nevent). */
export function QuoteCard({ quote }: { quote: QuoteRef }) {
  const note = useNote(quote.id, quote.relays);
  const navigate = useNavigate();
  const event = note.data;
  const blocked = useIsBlocked(event?.pubkey);
  if (blocked) return null;
  if (note.isLoading) {
    // Shaped like the quote it stands for: author line and two lines of text.
    return (
      <div className="rounded-xl border px-3 py-2" aria-hidden="true">
        <div className="flex h-6 items-center gap-1.5">
          <Skeleton className="size-5 rounded-full" />
          <Skeleton className="h-3.5 w-28" />
        </div>
        <Skeleton className="mt-1.5 h-3.5 w-full" />
        <Skeleton className="mt-1.5 mb-0.5 h-3.5 w-3/4" />
      </div>
    );
  }
  if (!event) return <p className="rounded-xl border px-3 py-2 text-sm text-muted-foreground">{t('Post not found')}</p>;
  const media = imetaMedia(event);
  return (
    <div
      onClick={(clickEvent) => {
        clickEvent.stopPropagation();
        // Photos, videos and links inside the quote do their own thing.
        if (!clickEvent.currentTarget.contains(clickEvent.target as Node) || isInteractive(clickEvent.target)) return;
        navigate(postRoute(event));
      }}
      className="cursor-pointer rounded-xl border px-3 py-2 transition-colors hover:bg-accent/40"
    >
      <div className="flex h-6 items-center gap-1.5 text-sm">
        <Link to={postRoute(event)} className="flex min-w-0 items-center gap-1.5 rounded-sm hover:underline">
          <UserAvatar pubkey={event.pubkey} className="size-5" />
          <AuthorName pubkey={event.pubkey} className="min-w-0 truncate font-bold" />
        </Link>
        <span className="shrink-0 text-muted-foreground" aria-hidden="true">·</span>
        <RelativeTime seconds={event.created_at} short className="shrink-0 text-muted-foreground" />
        <SocialBlockMenu pubkey={event.pubkey} className="ms-auto -me-1.5 pointer-coarse:-my-2.5" />
      </div>
      {/* A quote stays small: its photos are thumbnails, opened full size on tap. */}
      <MessageText content={mediaPostText(event)?.text ?? event.content} emojiTags={event.tags} imageUrls={media.images} videoUrls={media.videos} posters={media.posters} mediaSizes={media.sizes} mediaAlts={media.alts} hashtags fullMedia={false} className="mt-1 text-sm [&>p]:line-clamp-6" />
      {event.kind === ZAP_GOAL && !contentWarning(event) && <GoalView event={event} variant="quote" />}
    </div>
  );
}
