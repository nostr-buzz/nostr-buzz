import type { NostrEvent } from '@nostrify/nostrify';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Bell, BellOff, BellRing, Bot, Braces, ChartNoAxesColumn, Clapperboard, Copy, FileText, Flag, Image as ImageIcon, ListPlus, type LucideIcon, MessageCircle, MessagesSquare, MessageSquare, Mic, MoreHorizontal, Quote, Repeat2, Share, Tag, Target, Trash2, UserMinus, UserPlus, UsersRound } from 'lucide-react';
import { type MouseEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { ProfileLink } from '@/components/ProfileLink';
import { RelativeTime } from '@/components/RelativeTime';
import { JoinToastAction } from '@/components/auth/SignInHost';
import { BlockDialog } from '@/components/chat/BlockControls';
import { MessageText, type QuoteRef } from '@/components/chat/MessageText';
import { AuthorName, ProfileEmojiText, UserAvatar } from '@/components/chat/UserAvatar';
import { ComposeDialog } from '@/components/social/PostComposer';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { ProfileHoverCard } from '@/components/social/ProfileHoverCard';
import { PostShareSheet } from '@/components/social/ShareSheet';
import { EngagementSummary } from '@/components/social/EngagementSummary';
import { FeedLine } from '@/components/social/FeedLine';
import { AddReactionButton, LikeWithReactions, SocialReactions } from '@/components/social/SocialReactions';
import { ExternalIds } from '@/components/social/ExternalId';
import { StoryAvatar } from '@/components/social/StoryAvatar';
import { DeletePostDialog } from '@/components/social/DeletePostDialog';
import { AddToListDialog, BookmarkMenuItem, PinMenuItem } from '@/components/social/Lists';
import { LabelDialog, PostLabels } from '@/components/social/PostLabels';
import { RawEventDialog } from '@/components/social/RawEventDialog';
import { ReportDialog } from '@/components/social/ReportDialog';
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
import { useIsBlocked, useMuteThread, useMutedThreads } from '@/hooks/useBlockList';
import { useNip05Verified } from '@/hooks/useNip05';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCoversMedia } from '@/hooks/useCovers';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useIsFollowing, useSetFollowing } from '@/hooks/useFollowActions';
import { useSocialChatReference } from '@/hooks/useSocialChatReference';
import { noteQueryKey, type PostStats, usePostStats, useNote, useSocialRelays, useSocialActions } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { useVisibleReactionReads } from '@/hooks/useVisibleReactionReads';
import { signedProfileUrl } from '@/hooks/useZapIssuers';
import { conversationRoute } from '@/lib/dm/conversation';
import { setSocialReplyDraft } from '@/lib/drafts';
import { uniqueRelays } from '@/lib/dm/relays';
import { articleRelayHints } from '@/lib/social/articles';
import { profileExtras } from '@/lib/profileExtras';
import { displayName, prettyNip05 } from '@/lib/format';
import { compactCount, contentWarning, isReply, NOTE, postRoute, postSubject, postText, PUBLIC_MESSAGE, replyInfo, shareUrl } from '@/lib/social/notes';
import { POLL } from '@/lib/social/polls';
import { ZAP_GOAL } from '@/lib/social/goals';
import { isDrawnKind } from '@/lib/social/drawnKinds';
import { bridgedFrom } from '@/lib/social/externalIds';
import { provenWork } from '@/lib/proofOfWork';
import { isLibraryKind } from '@/lib/social/library';
import { imetaMedia, mediaPostText, PICTURE, SHORT_VIDEO, VIDEO } from '@/lib/social/media';
import { FILE, isProtected, parseVoiceNote, THREAD, threadAnswerTo, threadTitle, VOICE } from '@/lib/social/postKinds';
import { appOf, placeOf, sourceRoute } from '@/lib/social/sources';
import { PostAttachment } from '@/components/social/PostAttachment';
import { PollView } from '@/components/social/Poll';
import { GoalView } from '@/components/social/Goal';
import { PostTranslation } from '@/components/social/PostTranslation';
import { useCommunity } from '@/hooks/useCommunities';
import { communityRoute, parseCommunityAddress, postCommunity } from '@/lib/social/communities';
import { cn } from '@/lib/utils';
import { hasZapSplits } from '@/lib/social/zapSplits';
import { canZap, fetchLnurlPay } from '@/lib/zap';
import { zapTier } from '@/lib/zapTiers';

import { madeWithOurClient } from '@/lib/clientTag';
import { t, tf } from '@/lib/i18n';
import { useReminder } from '@/lib/reminders';
import { formatPostTime } from '@/lib/social/postQueue';
import { RemindMeDialog } from '@/components/RemindMeDialog';
const HEX64 = /^[0-9a-f]{64}$/;

/** Clicks on links, buttons and menus inside a card must not also open the post. */
function isInteractive(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('a, button, video, audio, [role="menuitem"], [role="dialog"], [role="slider"], input, textarea');
}

export { PostSkeleton } from '@/components/loading/ContentSkeletons';

interface PostCardProps {
  event: NostrEvent;
  stats?: ReturnType<typeof usePostStats>;
  /** "focus": the main post of a thread page (larger, not clickable). */
  variant?: 'feed' | 'focus';
  /** Draw a line down from the avatar to the next post (thread context). */
  threadLine?: boolean;
  /** Among replies: the text stays beside the avatar, so the lines between posts read as a tree. */
  inThread?: boolean;
  /** Say above the card what kind of post it is, when it is not a plain one. */
  labelled?: boolean;
  relayHints?: string[];
  /** Leave out the community a post was made in (on that community's own page). */
  hideCommunity?: boolean;
}

export function PostCard(props: PostCardProps) {
  const blocked = useIsBlocked(props.event.pubkey);
  // Inside a thread a blocked post leaves a quiet row, so the conversation shows no silent gap.
  if (blocked) return props.threadLine ? <p className="mx-4 my-2 rounded-xl border px-3 py-2 text-sm text-muted-foreground">{t('Post from a blocked account')}</p> : null;
  return props.stats
    ? <PostContent key={props.event.id} {...props} stats={props.stats} />
    : <StandalonePost key={props.event.id} {...props} />;
}

function StandalonePost(props: PostCardProps) {
  const stats = usePostStats([props.event.id]);
  return <PostContent {...props} stats={stats} />;
}

const KIND_LINES: Record<number, { Icon: LucideIcon; label: string }> = {
  [POLL]: { Icon: ChartNoAxesColumn, label: t('Poll') },
  [ZAP_GOAL]: { Icon: Target, label: t('Zap goal') },
  [THREAD]: { Icon: MessagesSquare, label: t('Thread') },
  [VOICE]: { Icon: Mic, label: t('Voice note') },
  [FILE]: { Icon: FileText, label: t('File') },
  [PICTURE]: { Icon: ImageIcon, label: t('Photos') },
  [VIDEO]: { Icon: Clapperboard, label: t('Video') },
  [SHORT_VIDEO]: { Icon: Clapperboard, label: t('Video') },
};

/** A small line above a post that is not a plain one: a poll, a voice note, photos. */
function PostKindLine({ event }: { event: NostrEvent }) {
  const line = KIND_LINES[event.kind];
  return line ? <FeedLine icon={<line.Icon />}>{line.label}</FeedLine> : null;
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

function PostContent({ event, stats, variant = 'feed', threadLine, inThread, labelled, relayHints = [], hideCommunity }: PostCardProps & { stats: ReturnType<typeof usePostStats> }) {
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
  const media = useMemo(() => imetaMedia(event), [event]);
  // Photo and video posts (NIP-68, NIP-71) keep their media in tags, not in the text.
  const mediaPost = useMemo(() => mediaPostText(event), [event]);
  const { settings: { coverReported } } = useChatSettings();
  const reports = coverReported ? postStats.reportedBy.length : 0;
  const warning = contentWarning(event) ?? (reports === 1 ? t('Reported by someone you follow') : reports ? tf('Reported by {n} people you follow', { n: reports }) : undefined);
  const [revealed, setRevealed] = useState(false);
  const [uncovered, setUncovered] = useState(false);
  const cover = useCoversMedia()(event.pubkey) && !uncovered ? { label: t("From someone you don't follow"), onShow: () => setUncovered(true) } : undefined;
  // In a thread, the answer someone meant to answer names its author on the `q` tag.
  const meant = threadAnswerTo(event) ? event.tags.find(([name]) => name === 'q')?.[3] : undefined;
  const replyTo = meant && HEX64.test(meant) ? meant
    : isReply(event) || event.tags.some(([name]) => name === 'E') ? event.tags.find(([name, value]) => name === 'p' && HEX64.test(value ?? ''))?.[1] : undefined;
  const voice = parseVoiceNote(event);
  // Drawn whole by its own card: the text may be code, JSON or a page of Markdown.
  const thing = isLibraryKind(event.kind);
  const title = thing ? undefined : mediaPost?.title || threadTitle(event) || (/^re:/i.test(postSubject(event)) ? '' : postSubject(event));
  const community = postCommunity(event);
  const focus = variant === 'focus';
  const bridged = focus ? bridgedFrom(event) : undefined;
  const work = focus ? provenWork(event) : 0;

  const hints = articleRelayHints(relayHints);
  const path = postRoute(event, hints);
  const seed = () => client.setQueryData(noteQueryKey(event.id, uniqueRelays([...hints, ...relays])), event);
  const open = (clickEvent: MouseEvent) => {
    if (focus || !clickEvent.currentTarget.contains(clickEvent.target as Node) || isInteractive(clickEvent.target) || window.getSelection()?.toString()) return;
    seed();
    // Like any link: Cmd, Ctrl or the middle button opens the post in a new tab.
    if (clickEvent.metaKey || clickEvent.ctrlKey || clickEvent.button === 1) window.open(path, '_blank', 'noopener');
    else navigate(path);
  };

  // The replies of a thread keep their text beside the avatar; everywhere else it goes below.
  const beside = !focus && (!!threadLine || !!inThread);
  const address = verified && metadata?.nip05 ? prettyNip05(metadata.nip05) : undefined;
  const app = focus ? appOf(event) : undefined;
  const place = focus ? placeOf(event) : undefined;
  const avatar = <StoryAvatar pubkey={event.pubkey} metadata={metadata} emojiTags={author.data?.event?.tags} className={focus ? 'size-12' : 'size-10'} />;
  const authorName = (
    <ProfileHoverCard pubkey={event.pubkey}>
      <ProfileLink pubkey={event.pubkey} className="min-w-0 shrink truncate font-bold hover:underline" dir="auto">
        <ProfileEmojiText text={displayName(event.pubkey, metadata)} tags={author.data?.event?.tags ?? []} />
      </ProfileLink>
    </ProfileHoverCard>
  );
  const bot = profileExtras(author.data?.event).bot && <Bot className="size-4 shrink-0 text-muted-foreground" aria-label={t('Bot')} />;
  const time = <RelativeTime seconds={event.created_at} short className="shrink-0 text-muted-foreground hover:underline" />;
  const menu = <PostMenu event={event} relayHints={relayHints} className="ms-auto shrink-0" />;

  const body = (
    <>
      {!hideCommunity && community && <CommunityTag address={community} />}
      {event.kind === PUBLIC_MESSAGE && <p className="text-sm text-muted-foreground">{t('Public message')}</p>}
      {replyTo && (
        <p className="text-sm text-muted-foreground">
          {t('Replying to')}{' '}
          <ProfileLink pubkey={replyTo} className="text-amber-700 hover:underline dark:text-amber-400">
            @<AuthorName pubkey={replyTo} />
          </ProfileLink>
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
        {title && <p dir="auto" className={cn('mt-0.5 font-semibold break-words', focus ? 'text-xl' : 'text-base')}>{title}</p>}
        {!voice && !thing && <MessageText
          content={mediaPost?.text ?? postText(event)} emojiTags={event.tags}
          imageUrls={media.images}
          videoUrls={media.videos}
          posters={media.posters}
          mediaSizes={media.sizes}
          mediaAlts={media.alts}
          mediaLayout="grid"
          cover={cover}
          hashtags
          clamp={!focus}
          renderQuote={(quote) => <QuoteCard quote={quote} />}
          className={cn('mt-0.5 leading-normal', focus ? 'text-lg' : 'text-[15px]')}
        />}
        <PostAttachment event={event} focus={focus} />
        {!thing && <ExternalIds event={event} />}
        </>
      )}
      {(!warning || revealed) && !voice && !thing && <PostTranslation text={postText(event)} />}
      {event.kind === POLL && (!warning || revealed) && <PollView event={event} />}
      {event.kind === ZAP_GOAL && (!warning || revealed) && <GoalView event={event} live={focus} />}

      {focus && !thing && <PostLabels event={event} />}
      {focus && (
        <p className="mt-3 border-b pb-3 text-sm text-muted-foreground">
          <RelativeTime seconds={event.created_at} />
          {app && <> · <Link to={sourceRoute({ type: 'app', value: app })} className="hover:underline">{tf('via {client}', { client: madeWithOurClient(event.tags) ? 'nostr.buzz' : app })}</Link></>}
          {place && <> · <Link to={sourceRoute({ type: 'place', value: place })} className="hover:underline">{t('Nearby posts')}</Link></>}
          {isProtected(event) && <> · {t('Protected')}</>}
          {bridged && <> · <a href={bridged.href} target="_blank" rel="noopener noreferrer nofollow" className="hover:underline">{tf('From {name}', { name: bridged.network })}</a></>}
          {work > 0 && <> · <span title={t('This post took computing time to make, which keeps spam away.')}>{tf('Proof of work {n}', { n: work })}</span></>}
        </p>
      )}
      {focus && <EngagementSummary stats={postStats} />}

      {/* Unknown (undefined) until the author's profile arrives. */}
      <PostActions event={event} path={path} focus={focus} stats={postStats} canZapAuthor={canZap(metadata) || hasZapSplits(event) || (author.isPending ? undefined : false)} />
      {postStats.zaps.length > 0 && <ZapActivity zaps={postStats.zaps} focus={focus} />}
    </>
  );

  return (
    <article
      onClick={open}
      onAuxClick={clickEvent => clickEvent.button === 1 && open(clickEvent)}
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
      {labelled && <PostKindLine event={event} />}
      {beside ? (
        <div className="flex gap-3 px-4 py-3">
          <div className="flex shrink-0 flex-col items-center">
            {avatar}
            {threadLine && <span className="mt-1 w-0.5 flex-1 rounded-full bg-border" aria-hidden="true" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1 text-[15px] leading-5">
              {/* The name keeps its room; the address gives way first. */}
              {authorName}
              {address && <span className="min-w-0 shrink-[4] truncate text-muted-foreground" dir="ltr">{address}</span>}
              {bot}
              <span className="shrink-0 text-muted-foreground" aria-hidden="true">·</span>
              {time}
              {menu}
            </div>
            {body}
          </div>
        </div>
      ) : (
        <div className="px-4 py-3">
          {/* Two lines beside the photo; the text and pictures below have the card's whole width. */}
          <div className="mb-2 flex items-center gap-3">
            {avatar}
            <div className="min-w-0 flex-1 leading-5">
              <div className="flex min-w-0 items-center gap-1 text-[15px]">{authorName}{bot}</div>
              {(address || !focus) && (
                <div className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
                  {address && <span className="min-w-0 truncate" dir="ltr">{address}</span>}
                  {address && !focus && <span className="shrink-0" aria-hidden="true">·</span>}
                  {!focus && time}
                </div>
              )}
            </div>
            {menu}
          </div>
          {body}
        </div>
      )}
    </article>
  );
}

/** How long a like or repost stays as tapped while the relays' counts catch up. */
const SETTLE_MS = 12_000;

function PostActions({ event, path, focus, stats, canZapAuthor }: { event: NostrEvent; path: string; focus: boolean; stats: PostStats; canZapAuthor: boolean | undefined }) {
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
  const [sharing, setSharing] = useState(false);

  const isLiked = liked ?? !!stats.myLike;
  const likes = stats.likes + (liked === true && !stats.myLike ? 1 : 0) - (liked === false && stats.myLike ? 1 : 0);
  // Undoing a repost shows at once too, like making one.
  const [unreposted, setUnreposted] = useState(false);
  const isReposted = !unreposted && (reposted || stats.myReposts.length > 0);
  const reposts = Math.max(0, stats.reposts + (reposted && !stats.myReposts.length ? 1 : 0) - (unreposted && stats.myReposts.length ? 1 : 0));
  const zapped = !!user && stats.zaps.some(zap => zap.verified && !zap.anonymous && zap.actor === user.pubkey);

  const fail = (title: string) => (error: unknown) =>
    toast({ title, description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
  const needLogin = () => {
    if (user) return false;
    toast({ title: t('Join to like, reply and repost'), action: <JoinToastAction /> });
    return true;
  };

  // Taps never wait for the relay: the heart follows the finger and the last tap wins.
  const likeWanted = useRef<boolean>(undefined);
  const likeBusy = useRef(false);
  const likeSent = useRef<{ event: NostrEvent | undefined }>(undefined);
  const likeRelease = useRef<number>(undefined);
  const repostRelease = useRef<number>(undefined);
  useEffect(() => () => { window.clearTimeout(likeRelease.current); window.clearTimeout(repostRelease.current); }, []);
  const toggleLike = async () => {
    if (needLogin()) return;
    const next = !isLiked;
    likeWanted.current = next;
    setLiked(next);
    if (likeBusy.current) return;
    likeBusy.current = true;
    window.clearTimeout(likeRelease.current);
    // What was just published counts before the relays echo it back.
    let mine: NostrEvent | undefined = likeSent.current ? likeSent.current.event : stats.myLike;
    try {
      while (likeWanted.current !== !!mine) {
        if (mine) {
          await actions.unlike(mine);
          mine = undefined;
        } else mine = await actions.like(event);
        likeSent.current = { event: mine };
      }
      // The heart stays as tapped until the counts have had time to catch up: letting go at
      // once showed the old state for a moment, and a tap in that moment liked twice.
      likeRelease.current = window.setTimeout(() => {
        if (likeBusy.current) return;
        likeSent.current = undefined;
        setLiked(undefined);
      }, SETTLE_MS);
    } catch (error) {
      fail(likeWanted.current ? t('Could not like') : t('Could not unlike'))(error);
      likeSent.current = undefined;
      setLiked(undefined);
    } finally {
      likeBusy.current = false;
    }
  };

  const repost = () => {
    if (needLogin() || isReposted) return;
    window.clearTimeout(repostRelease.current);
    setUnreposted(false);
    setReposted(true);
    void actions.repost(event, stats.lastRepostAt).then(
      () => { repostRelease.current = window.setTimeout(() => setReposted(false), SETTLE_MS); },
      (error: unknown) => { fail(t('Could not repost'))(error); setReposted(false); },
    );
  };

  const undoRepost = () => {
    if (unreposted) return;
    window.clearTimeout(repostRelease.current);
    setReposted(false);
    setUnreposted(true);
    void actions.remove(stats.myReposts).then(
      () => { repostRelease.current = window.setTimeout(() => setUnreposted(false), SETTLE_MS); },
      (error: unknown) => { fail(t('Could not undo repost'))(error); setUnreposted(false); },
    );
  };

  // On phones each action owns one full grid cell, including its touch target.
  const button = 'relative flex h-9 items-center gap-1 justify-self-start rounded-full px-2 text-sm text-muted-foreground tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none max-sm:h-11 max-sm:w-full max-sm:min-w-0 max-sm:justify-center max-sm:gap-0.5 max-sm:px-0 sm:pointer-coarse:h-11';
  const count = (n: number) => <RollingCount value={n} />;

  return (
    <>
    <div role="group" aria-label={t('Post actions')} className={cn('mt-1.5 -mx-2 grid items-center',
      // The feed keeps X's five; the emoji picker joins them on the post's own page.
      focus ? 'grid-cols-6 sm:grid-cols-[repeat(5,minmax(0,1fr))_auto]' : 'grid-cols-5 sm:grid-cols-[repeat(4,minmax(0,1fr))_auto]')}>
      <button type="button" data-post-action="reply" aria-label={tf('Reply ({n})', { n: stats.replies })} className={cn(button, 'hover:bg-sky-500/10 hover:text-sky-600 dark:hover:text-sky-400')} onClick={() => !needLogin() && setDialog('reply')}>
        <MessageCircle className="size-[18px] shrink-0" />
        {count(stats.replies)}
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-post-action="repost"
            aria-label={tf('Repost ({n})', { n: reposts })}
            className={cn(button, 'hover:bg-emerald-500/10 hover:text-emerald-600 dark:hover:text-emerald-400', isReposted && 'text-emerald-600 dark:text-emerald-400')}
          >
            <Repeat2 className="size-[18px] shrink-0" />
            {count(reposts)}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => stats.myReposts.length ? undoRepost() : repost()} disabled={(reposted && !stats.myReposts.length) || (unreposted && stats.myReposts.length > 0)}>
            <Repeat2 /> {stats.myReposts.length ? t('Undo repost') : t('Repost')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => !needLogin() && setDialog('quote')}>
            <Quote /> {t('Quote')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <LikeWithReactions ref={likeRef} events={stats.reactions} viewer={user?.pubkey} onSend={(token, tags) => actions.react(event, token, tags)} onRemove={actions.removeReactions} data-post-action="like" signedIn={!!user} aria-label={tf('Like ({n})', { n: likes })} liked={isLiked} className={cn(button, 'hover:bg-pink-500/10 hover:text-pink-600 dark:hover:text-pink-400', isLiked && 'text-pink-600 dark:text-pink-400')} onClick={toggleLike}>
        {count(likes)}
      </LikeWithReactions>

      {focus && <AddReactionButton events={stats.reactions} viewer={user?.pubkey} onSend={(token, tags) => actions.react(event, token, tags)} onRemove={actions.removeReactions}
        onNeedLogin={needLogin} className={cn(button, 'hover:bg-amber-500/10 hover:text-amber-600 dark:hover:text-amber-400')} />}

      <ZapButton
        event={event}
        zappable={canZapAuthor}
        zapped={zapped}
        className={cn(button, 'hover:bg-amber-500/10 hover:text-amber-600 disabled:opacity-40 aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground dark:hover:text-amber-400 dark:aria-disabled:hover:text-muted-foreground')}
        needLogin={needLogin}
        onOpen={(sats) => {
          setZapSats(sats);
          setDialog('zap');
        }}
      />

      <button type="button" aria-label={t('Share')} aria-haspopup="dialog" className={cn(button, 'hover:bg-sky-500/10 hover:text-sky-600 dark:hover:text-sky-400')} onClick={() => setSharing(true)}>
        <Share className="size-[18px]" />
      </button>
    </div>
      {sharing && <PostShareSheet event={event} path={path} url={shareUrl(event)} onClose={() => setSharing(false)} />}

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
  const { toast } = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [listing, setListing] = useState(false);
  const [labeling, setLabeling] = useState(false);
  const [source, setSource] = useState(false);
  const reminder = useReminder(user?.pubkey, event.id);
  const mine = user?.pubkey === event.pubkey;
  // A thread is named by its first post, so muting works from any reply in it.
  const threadId = replyInfo(event).rootId ?? event.id;
  const quiet = useMutedThreads().has(threadId);
  const muteThread = useMuteThread();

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
          {user && !mine && <FollowMenuItem pubkey={event.pubkey} />}
          {user && !mine && (
            <DropdownMenuItem onSelect={() => setListing(true)}>
              <ListPlus /> {t('Add to list')}
            </DropdownMenuItem>
          )}
          {user && (event.kind === NOTE || event.kind === POLL) && <BookmarkMenuItem event={event} />}
          {mine && event.kind === NOTE && <PinMenuItem event={event} />}
          {user && (
            <DropdownMenuItem onSelect={() => setReminding(true)}>
              {reminder ? <BellRing /> : <Bell />} {reminder ? tf('Reminder {when}', { when: formatPostTime(reminder.at) }) : t('Remind me')}
            </DropdownMenuItem>
          )}
          {user && <DropdownMenuItem onSelect={() => setLabeling(true)}><Tag /> {t('Labels')}</DropdownMenuItem>}
          {user && event.kind === NOTE && (
            <DropdownMenuItem onSelect={() => muteThread(threadId, !quiet)}>
              {quiet ? <Bell /> : <BellOff />} {quiet ? t('Unmute thread') : t('Mute thread')}
            </DropdownMenuItem>
          )}
          {user && !mine && <MessageAuthorMenuItem event={event} relayHints={relayHints} viewer={user.pubkey} />}
          <DropdownMenuItem onSelect={() => setSource(true)}><Braces /> {t('View source')}</DropdownMenuItem>
          {user && (
            <>
              <DropdownMenuSeparator />
              {mine ? (
                <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
                  <Trash2 /> {t('Delete post')}
                </DropdownMenuItem>
              ) : (
                <>
                  <DropdownMenuItem variant="destructive" onSelect={() => setReporting(true)}>
                    <Flag /> {t('Report post')}
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onSelect={() => setConfirmBlock(true)}>
                    <Ban /> {t('Block')}
                  </DropdownMenuItem>
                </>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {confirmDelete && <DeletePostDialog targets={[event]} relayHints={relayHints} onClose={() => setConfirmDelete(false)} />}
      {source && <RawEventDialog event={event} onClose={() => setSource(false)} />}
      {labeling && <LabelDialog event={event} onClose={() => setLabeling(false)} />}
      {listing && <AddToListDialog pubkey={event.pubkey} onClose={() => setListing(false)} />}
      {reminding && user && (
        <RemindMeDialog owner={user.pubkey} target={event.id} body={event.content} url={postRoute(event)}
          onClose={() => setReminding(false)} />
      )}
      {user && !mine && <BlockDialog pubkey={event.pubkey} open={confirmBlock} onOpenChange={setConfirmBlock} />}
      {user && !mine && reporting && <ReportDialog pubkey={event.pubkey} eventId={event.id} onClose={() => setReporting(false)} />}
    </>
  );
}

/** A count under a post. A change rolls in from the side it came from; the first paint stays still. */
function RollingCount({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const [rolled, setRolled] = useState<'up' | 'down'>();
  if (value !== shown) {
    setRolled(value > shown ? 'up' : 'down');
    setShown(value);
  }
  return (
    <span key={rolled ? value : 'first'} className={cn('text-start empty:max-sm:hidden sm:min-w-[2ch]',
      rolled && 'motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200',
      rolled === 'up' && 'motion-safe:slide-in-from-bottom-2', rolled === 'down' && 'motion-safe:slide-in-from-top-2')}>
      {value > 0 ? compactCount(value) : ''}
    </span>
  );
}

/** "Follow" or "Unfollow" for a post's author, in its menu. Menus mount their items only while open. */
function FollowMenuItem({ pubkey }: { pubkey: string }) {
  const following = useIsFollowing(pubkey);
  const { follow, unfollow, pending } = useSetFollowing();
  const name = displayName(pubkey, useAuthor(pubkey).data?.metadata);
  return (
    <DropdownMenuItem disabled={pending} onSelect={() => following ? unfollow(pubkey) : follow(pubkey)}>
      {following ? <UserMinus /> : <UserPlus />}
      <span className="min-w-0 truncate" dir="auto">{tf(following ? 'Unfollow {name}' : 'Follow {name}', { name })}</span>
    </DropdownMenuItem>
  );
}

/** Opens the author's chat, with the post ready to answer when a chat can show it as a card. */
function MessageAuthorMenuItem({ event, relayHints, viewer }: { event: NostrEvent; relayHints: string[]; viewer: string }) {
  const navigate = useNavigate();
  const reference = useSocialChatReference(event, postRoute(event, articleRelayHints(relayHints)));
  return (
    <DropdownMenuItem onSelect={() => {
      if (reference) setSocialReplyDraft(viewer, event.pubkey, reference);
      navigate(conversationRoute(event.pubkey));
    }}>
      <MessageSquare /> {t('Message')}
    </DropdownMenuItem>
  );
}

/** A post quoted inside another (nostr:note / nevent). */
export function QuoteCard({ quote }: { quote: QuoteRef }) {
  const note = useNote(quote.id, quote.relays);
  const navigate = useNavigate();
  const event = note.data;
  const blocked = useIsBlocked(event?.pubkey);
  const covers = useCoversMedia();
  const [uncovered, setUncovered] = useState(false);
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
  const thing = isLibraryKind(event.kind);
  const cover = covers(event.pubkey) && !uncovered ? { label: t("From someone you don't follow"), onShow: () => setUncovered(true) } : undefined;
  const title = thing ? undefined : threadTitle(event);
  const voice = parseVoiceNote(event);
  return (
    <div
      onClick={(clickEvent) => {
        clickEvent.stopPropagation();
        // Photos, videos and links inside the quote do their own thing.
        if (!clickEvent.currentTarget.contains(clickEvent.target as Node) || isInteractive(clickEvent.target)) return;
        if (clickEvent.metaKey || clickEvent.ctrlKey) window.open(postRoute(event), '_blank', 'noopener');
        else navigate(postRoute(event));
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
      {title && <p dir="auto" className="mt-1 text-sm font-semibold break-words">{title}</p>}
      {voice || thing ? null : isDrawnKind(event.kind) ? <MessageText content={mediaPostText(event)?.text ?? postText(event)} emojiTags={event.tags} imageUrls={media.images} videoUrls={media.videos} posters={media.posters} mediaSizes={media.sizes} mediaAlts={media.alts} hashtags fullMedia={false} cover={cover} className="mt-1 text-sm [&>p]:line-clamp-6" />
        : <p dir="auto" className="mt-1 line-clamp-3 text-sm text-muted-foreground">{event.tags.find(([name]) => name === 'alt')?.[1] ?? tf('Nostr event, kind {kind}', { kind: event.kind })}</p>}
      {!contentWarning(event) && <PostAttachment event={event} />}
      {event.kind === ZAP_GOAL && !contentWarning(event) && <GoalView event={event} variant="quote" />}
    </div>
  );
}
