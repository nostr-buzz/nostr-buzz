import type { NostrEvent } from '@nostrify/nostrify';
import { skipToken, useQuery } from '@tanstack/react-query';
import { Ban, Copy, Heart, Link2, MessageCircle, MessageSquare, MoreHorizontal, Quote, Repeat2, Share, Trash2, Zap } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type MouseEvent, type ReactNode, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { BlockDialog } from '@/components/chat/BlockControls';
import { MessageText, type QuoteRef } from '@/components/chat/MessageText';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { ComposeDialog } from '@/components/social/PostComposer';
import { ZapDialog } from '@/components/social/ZapDialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type PostStats, type PostZap, usePostStats, useNote, useSocialActions } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { signedProfileUrl } from '@/hooks/useZapIssuers';
import { conversationRoute } from '@/lib/dm/conversation';
import { displayName, shortNpub } from '@/lib/format';
import { compactCount, contentWarning, isReply, postRoute, REPOST, repostedEvent, repostedId, shareUrl, timeAgo } from '@/lib/social/notes';
import { cn } from '@/lib/utils';
import { sanitizeUrl } from '@/lib/sanitize';
import { canZap, fetchLnurlPay } from '@/lib/zap';

interface PostMedia {
  images: ReadonlySet<string>;
  videos: ReadonlySet<string>;
  /** A video's cover picture (imeta `image`). */
  posters: ReadonlyMap<string, string>;
}

/** Media links of a post, from its NIP-92 imeta tags (Blossom URLs often have no file extension). */
function imetaMedia(event: NostrEvent): PostMedia {
  const images = new Set<string>();
  const videos = new Set<string>();
  const posters = new Map<string, string>();
  for (const tag of event.tags) {
    if (tag[0] !== 'imeta') continue;
    const fields = new Map(tag.slice(1).map((field) => [field.slice(0, field.indexOf(' ')), field.slice(field.indexOf(' ') + 1)]));
    const url = fields.get('url');
    const mime = fields.get('m');
    if (!url) continue;
    if (mime?.startsWith('video/')) {
      videos.add(url);
      const poster = sanitizeUrl(fields.get('image'));
      if (poster) posters.set(url, poster);
    } else if (!mime || mime.startsWith('image/')) images.add(url);
  }
  return { images, videos, posters };
}

/** Clicks on links, buttons and menus inside a card must not also open the post. */
function isInteractive(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('a, button, [role="menuitem"], [role="dialog"], input, textarea');
}

/** A feed entry: a post, or a repost of one. */
export function FeedItem({ event, stats }: { event: NostrEvent; stats: ReturnType<typeof usePostStats> }) {
  if (event.kind === REPOST) return <RepostItem repost={event} stats={stats} />;
  return <PostCard event={event} stats={stats} />;
}

function RepostItem({ repost, stats }: { repost: NostrEvent; stats: ReturnType<typeof usePostStats> }) {
  const embedded = useMemo(() => repostedEvent(repost), [repost]);
  const fetched = useNote(embedded ? undefined : repostedId(repost));
  const inner = embedded ?? fetched.data ?? undefined;
  const header = (
    <Link
      to={`/${nip19.npubEncode(repost.pubkey)}`}
      className="flex items-center gap-2 pt-2 pl-12 text-xs font-semibold text-muted-foreground hover:underline"
    >
      <Repeat2 className="size-3.5" /> <AuthorName pubkey={repost.pubkey} /> reposted
    </Link>
  );
  if (!inner) return fetched.isLoading ? <PostSkeleton /> : null;
  return <PostCard event={inner} stats={stats} header={header} />;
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
  header?: ReactNode;
  /** Draw a line down from the avatar to the next post (thread context). */
  threadLine?: boolean;
}

export function PostCard(props: PostCardProps) {
  return props.stats ? <PostContent {...props} stats={props.stats} /> : <StandalonePost {...props} />;
}

function StandalonePost(props: PostCardProps) {
  const stats = usePostStats([props.event.id]);
  return <PostContent {...props} stats={stats} />;
}

function PostContent({ event, stats, variant = 'feed', header, threadLine }: PostCardProps & { stats: ReturnType<typeof usePostStats> }) {
  const navigate = useNavigate();
  const author = useAuthor(event.pubkey);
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
  const npub = nip19.npubEncode(event.pubkey);
  const media = useMemo(() => imetaMedia(event), [event]);
  const warning = contentWarning(event);
  const [revealed, setRevealed] = useState(false);
  const replyTo = isReply(event) ? event.tags.find(([name]) => name === 'p')?.[1] : undefined;
  const focus = variant === 'focus';

  const open = (clickEvent: MouseEvent) => {
    if (focus || isInteractive(clickEvent.target) || window.getSelection()?.toString()) return;
    navigate(postRoute(event));
  };

  return (
    <article
      onClick={open}
      className={cn('border-b transition-colors', !focus && 'cursor-pointer hover:bg-accent/30', threadLine && 'border-b-0')}
    >
      {header}
      <div className={cn('flex gap-3 px-4', header ? 'pt-1 pb-3' : 'py-3')}>
        <div className="flex shrink-0 flex-col items-center">
          <Link to={`/${npub}`} aria-label={`${displayName(event.pubkey, metadata)}'s profile`} className="rounded-full">
            <UserAvatar pubkey={event.pubkey} className={focus ? 'size-12' : 'size-10'} />
          </Link>
          {threadLine && <span className="mt-1 w-0.5 flex-1 rounded-full bg-border" aria-hidden="true" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 text-[15px]">
            <Link to={`/${npub}`} className="min-w-0 truncate font-bold hover:underline" dir="auto">
              {displayName(event.pubkey, metadata)}
            </Link>
            <span className="min-w-0 truncate text-muted-foreground">{metadata?.nip05 || shortNpub(event.pubkey)}</span>
            {!focus && (
              <>
                <span className="text-muted-foreground" aria-hidden="true">
                  ·
                </span>
                <time
                  dateTime={new Date(event.created_at * 1000).toISOString()}
                  title={new Date(event.created_at * 1000).toLocaleString()}
                  className="shrink-0 text-muted-foreground"
                >
                  {timeAgo(event.created_at)}
                </time>
              </>
            )}
            <PostMenu event={event} className="ml-auto" />
          </div>

          {replyTo && (
            <p className="text-sm text-muted-foreground">
              Replying to{' '}
              <Link to={`/${nip19.npubEncode(replyTo)}`} className="text-amber-700 hover:underline dark:text-amber-400">
                @<AuthorName pubkey={replyTo} />
              </Link>
            </p>
          )}

          {warning && !revealed ? (
            <button
              type="button"
              onClick={() => setRevealed(true)}
              className="mt-2 w-full rounded-xl border border-dashed px-4 py-3 text-left text-sm text-muted-foreground hover:bg-accent/50"
            >
              <span className="font-semibold text-foreground">{warning}</span> · Show
            </button>
          ) : (
            <MessageText
              content={event.content}
              imageUrls={media.images}
              videoUrls={media.videos}
              posters={media.posters}
              hashtags
              renderQuote={(quote) => <QuoteCard quote={quote} />}
              className={cn('mt-0.5 leading-normal', focus ? 'text-lg' : 'text-[15px]')}
            />
          )}

          {focus && (
            <p className="mt-3 border-b pb-3 text-sm text-muted-foreground">
              <time dateTime={new Date(event.created_at * 1000).toISOString()}>
                {new Date(event.created_at * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
              </time>
            </p>
          )}

          <PostActions event={event} stats={postStats} canZapAuthor={canZap(metadata)} />
          {postStats.zaps.length > 0 && <PostZaps key={event.id} zaps={postStats.zaps} focus={focus} />}
        </div>
      </div>
    </article>
  );
}

function PostZaps({ zaps, focus }: { zaps: PostZap[]; focus: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const preview = focus ? 5 : 2;
  const visible = expanded ? zaps : zaps.slice(0, preview);
  const verifiedMsats = zaps.reduce((sum, zap) => sum + (zap.verified ? Math.round(zap.sats * 1000) : 0), 0);

  return (
    <section aria-label="Zap activity" className="mt-1 border-t pt-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 font-semibold">
        <span className="inline-flex items-center gap-1"><Zap aria-hidden="true" className="size-3.5 text-amber-700 dark:text-amber-400" />Zaps</span>
        {Number.isSafeInteger(verifiedMsats) && verifiedMsats > 0 && (
          <span className="font-normal text-muted-foreground">
            {(verifiedMsats / 1000).toLocaleString()} {verifiedMsats === 1000 ? 'sat' : 'sats'} verified
          </span>
        )}
      </div>
      <ul className="mt-1 space-y-1.5">
        {visible.map(zap => (
          <li key={zap.paymentHash} className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-1.5">
              {zap.anonymous ? <span>Anonymous</span> : (
                <Link to={`/${nip19.npubEncode(zap.actor)}`} className="max-w-full truncate font-medium hover:underline" dir="auto">
                  <AuthorName pubkey={zap.actor} />
                </Link>
              )}
              <span className="font-medium text-amber-700 dark:text-amber-400">{zap.sats.toLocaleString()} {zap.sats === 1 ? 'sat' : 'sats'}</span>
              {!zap.verified && (
                <span className="text-xs text-muted-foreground" title="This signed public receipt could not be confirmed with the recipient’s current wallet.">
                  Reported zap
                </span>
              )}
            </div>
            {!zap.anonymous && zap.comment && <p dir="auto" className={cn('whitespace-pre-wrap wrap-anywhere text-muted-foreground', !focus && 'line-clamp-2')}>{zap.comment}</p>}
          </li>
        ))}
      </ul>
      {zaps.length > preview && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="mt-1 rounded py-1 font-medium hover:underline">
          {expanded ? 'Show fewer zaps' : `Show ${zaps.length - preview} more ${zaps.length - preview === 1 ? 'zap' : 'zaps'}`}
        </button>
      )}
    </section>
  );
}

function PostActions({ event, stats, canZapAuthor }: { event: NostrEvent; stats: PostStats; canZapAuthor: boolean }) {
  const { user } = useCurrentUser();
  const actions = useSocialActions();
  const { toast } = useToast();
  // Shown at once, before relays report the new like or repost.
  const [liked, setLiked] = useState<boolean | undefined>(undefined);
  const [reposted, setReposted] = useState(false);
  const [dialog, setDialog] = useState<'reply' | 'quote' | 'zap' | null>(null);

  const isLiked = liked ?? !!stats.myLike;
  const likes = stats.likes + (liked === true && !stats.myLike ? 1 : 0) - (liked === false && stats.myLike ? 1 : 0);
  const isReposted = reposted || stats.reposted;
  const reposts = stats.reposts + (reposted && !stats.reposted ? 1 : 0);
  const zapped = !!user && stats.zaps.some(zap => zap.verified && !zap.anonymous && zap.actor === user.pubkey);

  const fail = (title: string) => (error: unknown) =>
    toast({ title, description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
  const needLogin = () => {
    if (user) return false;
    toast({ title: 'Join to like, reply and repost' });
    return true;
  };

  const toggleLike = () => {
    if (needLogin()) return;
    if (isLiked) {
      setLiked(false);
      if (stats.myLike) actions.unlike(stats.myLike).catch(fail('Could not unlike'));
    } else {
      setLiked(true);
      actions.like(event).catch((error: unknown) => {
        setLiked(undefined);
        fail('Could not like')(error);
      });
    }
  };

  const repost = () => {
    if (needLogin() || isReposted) return;
    setReposted(true);
    actions.repost(event).then(
      () => toast({ title: 'Reposted' }),
      (error: unknown) => {
        setReposted(false);
        fail('Could not repost')(error);
      },
    );
  };

  const share = async () => {
    const url = shareUrl(event);
    try {
      if (navigator.share && window.matchMedia?.('(pointer: coarse)').matches) await navigator.share({ url });
      else {
        await navigator.clipboard.writeText(url);
        toast({ title: 'Link copied' });
      }
    } catch {
      // Share sheet closed.
    }
  };

  const button = 'flex items-center gap-1.5 rounded-full p-2 text-sm text-muted-foreground transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

  return (
    <div className="mt-1 -ml-2 flex max-w-md items-center justify-between">
      <button type="button" aria-label={`Reply (${stats.replies})`} className={cn(button, 'hover:bg-sky-500/10 hover:text-sky-500')} onClick={() => !needLogin() && setDialog('reply')}>
        <MessageCircle className="size-[18px]" />
        {stats.replies > 0 && compactCount(stats.replies)}
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Repost (${reposts})`}
            className={cn(button, 'hover:bg-emerald-500/10 hover:text-emerald-500', isReposted && 'text-emerald-500')}
          >
            <Repeat2 className="size-[18px]" />
            {reposts > 0 && compactCount(reposts)}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={repost} disabled={isReposted}>
            <Repeat2 /> {isReposted ? 'Reposted' : 'Repost'}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => !needLogin() && setDialog('quote')}>
            <Quote /> Quote
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <button type="button" aria-label={`Like (${likes})`} aria-pressed={isLiked} className={cn(button, 'hover:bg-pink-500/10 hover:text-pink-500', isLiked && 'text-pink-500')} onClick={toggleLike}>
        <Heart className={cn('size-[18px]', isLiked && 'fill-current')} />
        {likes > 0 && compactCount(likes)}
      </button>

      <button
        type="button"
        aria-label="Send a zap"
        disabled={!canZapAuthor}
        className={cn(button, 'hover:bg-amber-500/10 hover:text-amber-500 disabled:opacity-40', zapped && 'text-amber-500')}
        onClick={() => !needLogin() && setDialog('zap')}
      >
        <Zap className={cn('size-[18px]', zapped && 'fill-current')} />
      </button>

      <button type="button" aria-label="Share" className={cn(button, 'hover:bg-sky-500/10 hover:text-sky-500')} onClick={() => void share()}>
        <Share className="size-[18px]" />
      </button>

      {(dialog === 'reply' || dialog === 'quote') && (
        <ComposeDialog
          open
          onOpenChange={(value) => !value && setDialog(null)}
          {...(dialog === 'reply' ? { replyTo: event } : { quote: event })}
        />
      )}
      {dialog === 'zap' && <ZapDialog pubkey={event.pubkey} event={event} open onOpenChange={(value) => !value && setDialog(null)} />}
    </div>
  );
}

function PostMenu({ event, className }: { event: NostrEvent; className?: string }) {
  const { user } = useCurrentUser();
  const actions = useSocialActions();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const mine = user?.pubkey === event.pubkey;

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: `${label} copied` });
    } catch {
      toast({ title: 'Could not copy', variant: 'destructive' });
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Post options"
            className={cn('-my-1 rounded-full p-1.5 text-muted-foreground hover:bg-sky-500/10 hover:text-sky-500', className)}
          >
            <MoreHorizontal className="size-[18px]" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem onSelect={() => void copy(event.content, 'Text')}>
            <Copy /> Copy text
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copy(shareUrl(event), 'Link')}>
            <Link2 /> Copy link
          </DropdownMenuItem>
          {user && !mine && (
            <DropdownMenuItem onSelect={() => navigate(conversationRoute(event.pubkey))}>
              <MessageSquare /> Message
            </DropdownMenuItem>
          )}
          {user && (
            <>
              <DropdownMenuSeparator />
              {mine ? (
                <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
                  <Trash2 /> Delete
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem variant="destructive" onSelect={() => setConfirmBlock(true)}>
                  <Ban /> Block
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete post?</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>Relays are asked to remove it. Copies may remain.</AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() =>
                actions.remove(event).then(
                  () => toast({ title: 'Deleted' }),
                  (error: unknown) =>
                    toast({ title: 'Could not delete', description: error instanceof Error ? error.message : undefined, variant: 'destructive' }),
                )
              }
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {!mine && <BlockDialog pubkey={event.pubkey} open={confirmBlock} onOpenChange={setConfirmBlock} />}
    </>
  );
}

/** A post quoted inside another (nostr:note / nevent). */
export function QuoteCard({ quote }: { quote: QuoteRef }) {
  const note = useNote(quote.id, quote.relays);
  const navigate = useNavigate();
  const event = note.data;
  if (note.isLoading) return <Skeleton className="h-20 w-full rounded-xl" />;
  if (!event) return <p className="rounded-xl border px-3 py-2 text-sm text-muted-foreground">Post not found</p>;
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={(clickEvent) => {
        clickEvent.stopPropagation();
        // Photos, videos and links inside the quote do their own thing.
        if (isInteractive(clickEvent.target)) return;
        navigate(postRoute(event));
      }}
      onKeyDown={(keyEvent) => keyEvent.key === 'Enter' && keyEvent.target === keyEvent.currentTarget && navigate(postRoute(event))}
      className="cursor-pointer rounded-xl border px-3 py-2 transition-colors hover:bg-accent/40"
    >
      <div className="flex items-center gap-1.5 text-sm">
        <UserAvatar pubkey={event.pubkey} className="size-5" />
        <AuthorName pubkey={event.pubkey} className="min-w-0 truncate font-bold" />
        <span className="shrink-0 text-muted-foreground">· {timeAgo(event.created_at)}</span>
      </div>
      <MessageText content={event.content} imageUrls={imetaMedia(event).images} videoUrls={imetaMedia(event).videos} hashtags className="mt-1 line-clamp-6 text-sm" />
    </div>
  );
}
