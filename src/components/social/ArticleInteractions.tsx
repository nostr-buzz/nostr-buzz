import type { NostrEvent } from '@nostrify/nostrify';
import { Copy, MessageCircle, Quote, Repeat2, Share, Smile, Zap } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type RefObject, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { CustomEmojiText } from '@/components/CustomEmoji';
import { LoginArea } from '@/components/auth/LoginArea';
import { JoinToastAction } from '@/components/auth/SignInHost';
import { MessageText } from '@/components/chat/MessageText';
import { SendToChatDialog } from '@/components/chat/SendToChatDialog';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { LikeButton } from '@/components/social/LikeButton';
import { DeletePostDialog } from '@/components/social/DeletePostDialog';
import { AddReactionButton, SocialReactions } from '@/components/social/SocialReactions';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { SocialChatMenuItems } from '@/components/social/SocialChatMenuItems';
import { ZapActivity } from '@/components/social/ZapActivity';
import { ZapDialog } from '@/components/social/ZapDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAddressableInteractions } from '@/hooks/useArticleInteractions';
import { useComposerEmoji } from '@/hooks/useComposerEmoji';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { useVisibleReactionReads } from '@/hooks/useVisibleReactionReads';
import type { EmojiPack } from '@/lib/emojiPacks';
import { EMOJI_PACK_KIND } from '@/lib/social/notificationTarget';
import { type AddressableTarget, type Article, addressableCoordinate, articleRoute } from '@/lib/social/articles';
import { compactCount, contentWarning } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
interface ControlProps { target: AddressableTarget; hints: readonly string[]; reader?: boolean; articlePath?: string }

const control = 'inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full px-2 text-sm font-medium text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

const articleLabels = {
  actions: t('Article actions'),
  comments: t('Article comments'),
  repost: t('Repost article'),
  like: (n: number) => tf('Like article ({n})', { n }),
  unlike: (n: number) => tf('Unlike article ({n})', { n }),
  zap: t('Zap article'),
  verifiedZaps: (n: number) => tf('Zap article ({n} verified zaps)', { n }),
  share: t('Share article'),
  copy: t('Copy article link'),
  copied: t('Article link copied'),
  shareFailed: t('Could not share the article'),
  signIn: t('Sign in to interact with this article'),
};

const packLabels = {
  actions: t('Emoji pack actions'),
  comments: t('Emoji pack comments'),
  repost: t('Repost emoji pack'),
  like: (n: number) => tf('Like emoji pack ({n})', { n }),
  unlike: (n: number) => tf('Unlike emoji pack ({n})', { n }),
  zap: t('Zap emoji pack'),
  verifiedZaps: (n: number) => tf('Zap emoji pack ({n} verified zaps)', { n }),
  share: t('Share emoji pack'),
  copy: t('Copy emoji pack link'),
  copied: t('Emoji pack link copied'),
  shareFailed: t('Could not share the emoji pack'),
  signIn: t('Sign in to interact with this emoji pack'),
};

function InteractionComment({ event }: { event: NostrEvent }) {
  const warning = contentWarning(event);
  const [revealed, setRevealed] = useState(false);
  return (
    <li className="min-w-0 border-t py-3">
      <div className="flex items-center gap-2 text-sm">
        <Link to={`/${nip19.npubEncode(event.pubkey)}`} className="inline-flex min-w-0 items-center gap-2 rounded hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          <UserAvatar pubkey={event.pubkey} className="size-6 shrink-0" />
          <AuthorName pubkey={event.pubkey} className="truncate font-semibold" />
        </Link>
        <RelativeTime seconds={event.created_at} className="shrink-0 text-muted-foreground" />
        <span className="ms-auto"><SocialBlockMenu pubkey={event.pubkey} /></span>
      </div>
      {warning && !revealed
        ? <Button size="sm" variant="outline" className="mt-2 max-w-full" onClick={() => setRevealed(true)}><bdi className="truncate">{warning}</bdi>{' '}{t('· Show comment')}</Button>
        : <MessageText content={event.content} emojiTags={event.tags} previews={false} className="mt-2 whitespace-pre-wrap wrap-anywhere" />}
    </li>
  );
}

function InteractionComposeForm({ value, onChange, field, quote = false, busy, onSubmit }: {
  value: string; onChange: (value: string) => void; field?: RefObject<HTMLTextAreaElement | null>;
  quote?: boolean; busy: boolean; onSubmit: (text: string, tags: string[][]) => void;
}) {
  const local = useRef<HTMLTextAreaElement>(null);
  const input = field ?? local;
  const id = useId();
  const emoji = useComposerEmoji();
  return <form className="space-y-2" onSubmit={event => { event.preventDefault(); onSubmit(value, emoji.tags(value)); }}>
    {quote && <Label htmlFor={id}>{t('Your post')}</Label>}
    <Textarea id={id} ref={input} aria-label={quote ? t('Your post') : t('Write a comment')} placeholder={quote ? t('Add your thoughts…') : t('Write a comment…')}
      dir="auto" disabled={busy} value={value} onChange={event => onChange(event.target.value)} />
    <div className="flex items-center justify-between">
      <EmojiPicker onSelect={(token, definition) => {
        const area = input.current;
        if (!area || busy) return;
        emoji.remember(definition);
        const start = area.selectionStart;
        onChange(value.slice(0, start) + token + value.slice(area.selectionEnd));
        requestAnimationFrame(() => { area.focus(); area.setSelectionRange(start + token.length, start + token.length); });
      }}>
        <Button type="button" variant="ghost" size="icon" aria-label={t('Insert emoji')} disabled={busy}><Smile /></Button>
      </EmojiPicker>
      <Button type="submit" size="sm" className="rounded-full" disabled={busy || (!quote && !value.trim())}>
        {busy ? t('Posting…') : quote ? t('Post quote') : t('Post comment')}
      </Button>
    </div>
  </form>;
}

export function ArticleInteractions({ article, hints = article.relays ?? [], reader }: {
  article: Article; hints?: readonly string[]; reader?: boolean;
}) {
  return <AddressableInteractions target={article} hints={hints} reader={reader} articlePath={articleRoute(article, hints)} />;
}

export function EmojiPackInteractions({ pack, hints = [] }: { pack: EmojiPack; hints?: readonly string[] }) {
  const identifier = pack.event.tags.find(([name]) => name === 'd')?.[1];
  if (pack.event.kind !== EMOJI_PACK_KIND || identifier === undefined) return null;
  const target = { event: pack.event, identifier, title: pack.title };
  if (addressableCoordinate(target) !== pack.address) return null;
  return <AddressableInteractions target={target} hints={hints} />;
}

function AddressableInteractions(props: ControlProps) {
  const { user } = useCurrentUser();
  return <InteractionControls key={JSON.stringify([addressableCoordinate(props.target), user?.pubkey])} {...props} />;
}

function InteractionControls({ target, hints, reader = false, articlePath }: ControlProps) {
  const labels = target.event.kind === EMOJI_PACK_KIND ? packLabels : articleLabels;
  const row = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (reader || !row.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: '200px' });
    observer.observe(row.current);
    return () => observer.disconnect();
  }, [reader]);
  const { toast } = useToast();
  const [showComments, setShowComments] = useState(reader);
  const [limit, setLimit] = useState(10);
  const [text, setText] = useState('');
  const [quoting, setQuoting] = useState(false);
  const [quote, setQuote] = useState('');
  const [zapEvent, setZapEvent] = useState<NostrEvent>();
  const [removing, setRemoving] = useState<NostrEvent[]>();
  const [forward, setForward] = useState<string>();
  const [pending, setPending] = useState('');
  const active = reader || near || quoting || !!zapEvent || !!pending;
  const actions = useAddressableInteractions(target, hints, active);
  const { user, stats } = actions;
  const lock = useRef(false);
  const commentsId = useId();
  const commentInput = useRef<HTMLTextAreaElement>(null);
  // Unknown (undefined) until the author's profile arrives, as on posts.
  const zappable = actions.profileUrl ? true : actions.authorPending ? undefined : false;
  const loaded = active && !actions.loading;
  const liked = pending === 'like' || (pending !== 'unlike' && stats.myLikes.length > 0);
  const likeRef = useVisibleReactionReads<HTMLButtonElement>(
    loaded && user?.pubkey === target.event.pubkey ? target.event.pubkey : undefined, stats.incomingLikeIds,
  );
  const count = (n: number) => loaded && n > 0 ? compactCount(n) : null;
  const signIn = () => {
    if (!user) toast({ title: labels.signIn, action: <JoinToastAction /> });
    return !!user;
  };
  const failed = {
    repost: t('Could not repost'), like: t('Could not like'), unlike: t('Could not unlike'),
    comment: t('Could not comment'), 'post quote': t('Could not post quote'),
  };
  async function run(name: keyof typeof failed, task: () => Promise<unknown>) {
    if (lock.current || !signIn()) return;
    lock.current = true;
    setPending(name);
    try { await task(); }
    catch (error) { toast({ title: failed[name], description: error instanceof Error ? error.message : undefined, variant: 'destructive' }); }
    finally { lock.current = false; setPending(''); }
  }
  const link = () => new URL(actions.url, window.location.origin).href;
  async function share(copy: boolean) {
    try {
      if (copy) {
        await navigator.clipboard.writeText(link());
        toast({ title: labels.copied });
      } else await navigator.share({ title: target.title, url: link() });
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) toast({ title: copy ? t('Could not copy the link') : labels.shareFailed, variant: 'destructive' });
    }
  }

  return (
    <div ref={row} className="relative z-10 mt-3 min-w-0">
      <div role="group" aria-label={labels.actions} className="flex flex-wrap items-center justify-between gap-1 border-t pt-1">
        <button type="button" className={control} aria-label={tf('Comments ({n})', { n: stats.comments.length })} aria-expanded={showComments} aria-controls={commentsId}
          onClick={() => { if (reader) commentInput.current?.focus(); else setShowComments(!showComments); }}>
          <MessageCircle className="size-[18px]" />{count(stats.comments.length)}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={tf('Repost or quote ({reposts} reposts, {quotes} quotes)', { reposts: stats.reposts, quotes: stats.quotes })} className={cn(control, stats.reposted && 'text-emerald-700 dark:text-emerald-400')}>
              <Repeat2 className="size-[18px]" />{count(stats.reposts + stats.quotes)}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem disabled={!!pending || !loaded} onSelect={() => stats.reposted ? setRemoving(stats.myReposts) : void run('repost', actions.repost)}><Repeat2 /> {stats.reposted ? t('Undo repost') : labels.repost}</DropdownMenuItem>
            <DropdownMenuItem disabled={!!pending || !actions.url} onSelect={() => signIn() && setQuoting(true)}><Quote />{' '}{t('Quote in a post')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {removing && <DeletePostDialog targets={removing} onClose={() => setRemoving(undefined)} />}
        <LikeButton ref={likeRef} signedIn={!!user} liked={liked} className={cn(control, liked && 'text-pink-700 dark:text-pink-400')} disabled={!!pending || !loaded}
          aria-label={liked ? labels.unlike(stats.likes) : labels.like(stats.likes)}
          onClick={() => void run(stats.myLikes.length ? 'unlike' : 'like', actions.toggleLike)}>
          {count(stats.likes)}
        </LikeButton>
        <AddReactionButton events={stats.reactions} viewer={user?.pubkey} onSend={actions.react} onRemove={actions.removeReactions}
          onNeedLogin={signIn} className={control} />
        {/* An author who can't be zapped: muted but still tappable, so a tap can say why nothing opens. */}
        <button type="button" className={cn(control, 'aria-disabled:opacity-50 aria-disabled:hover:bg-transparent', stats.zapped && 'text-amber-700 dark:text-amber-400')}
          disabled={zappable === undefined} aria-disabled={zappable === false || undefined}
          title={zappable === false ? t("Can't receive zaps") : labels.zap} aria-label={labels.verifiedZaps(stats.zaps.length)}
          onClick={() => {
            if (zappable === false) toast({ title: t("Can't receive zaps") });
            else if (signIn()) setZapEvent(target.event);
          }}>
          <Zap className={cn('size-[18px]', stats.zapped && 'fill-current')} />{count(stats.zaps.length)}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={control} disabled={!actions.url} title={!actions.url ? t('This emoji pack identifier cannot be encoded as a link.') : undefined} aria-label={labels.share}><Share className="size-[18px]" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {typeof navigator.share === 'function' && <DropdownMenuItem onSelect={() => void share(false)}><Share />{' '}{labels.share}</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => void share(true)}><Copy />{' '}{labels.copy}</DropdownMenuItem>
            {user && articlePath && <SocialChatMenuItems event={target.event} path={articlePath} viewer={user.pubkey} onSend={setForward} />}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {user && forward && <SendToChatDialog text={forward} onClose={() => setForward(undefined)} />}
      <SocialReactions events={stats.reactions} viewer={user?.pubkey} targetAuthor={target.event.pubkey} onSend={actions.react} onRemove={actions.removeReactions} />
      {stats.zaps.length > 0 && <ZapActivity zaps={stats.zaps} focus={reader} />}
      {showComments && (
        <section id={commentsId} aria-label={labels.comments} className="mt-4 space-y-4">
          <h2 className="font-display text-xl font-bold">{t('Comments')}</h2>
          {user ? <InteractionComposeForm value={text} onChange={setText} field={commentInput} busy={!!pending}
            onSubmit={(body, tags) => void run('comment', async () => { await actions.comment(body, tags); setText(''); })} /> : <div className="flex flex-wrap items-center gap-3"><span className="text-sm text-muted-foreground">{t('Sign in to comment.')}</span><LoginArea /></div>}
          {stats.comments.length ? (
            <ul>{stats.comments.slice(0, limit).map(event => <InteractionComment key={event.id} event={event} />)}</ul>
          ) : <p role="status" className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{loaded ? t('No comments yet.') : t('Loading comments…')}</p>}
          {stats.comments.length > limit && <Button variant="outline" size="sm" onClick={() => setLimit(limit + 10)}>{t('Show more comments')}</Button>}
        </section>
      )}
      <Dialog open={quoting} onOpenChange={open => { if (!lock.current) setQuoting(open); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('Quote in a post')}</DialogTitle><DialogDescription dir="auto" className="line-clamp-2 wrap-anywhere"><CustomEmojiText text={target.title} tags={target.event.tags} /></DialogDescription></DialogHeader>
          <DialogBody>
            <InteractionComposeForm quote value={quote} onChange={setQuote} busy={!!pending}
              onSubmit={(body, tags) => void run('post quote', async () => { await actions.quote(body, tags); setQuote(''); setQuoting(false); })} />
          </DialogBody>
        </DialogContent>
      </Dialog>
      {zapEvent && <ZapDialog pubkey={zapEvent.pubkey} event={zapEvent} open onOpenChange={open => { if (!open) setZapEvent(undefined); }} />}
    </div>
  );
}
