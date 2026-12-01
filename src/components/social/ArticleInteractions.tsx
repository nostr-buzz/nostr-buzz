import type { NostrEvent } from '@nostrify/nostrify';
import { Copy, Heart, MessageCircle, Quote, Repeat2, Share, Zap } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { ZapActivity } from '@/components/social/ZapActivity';
import { ZapDialog } from '@/components/social/ZapDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useArticleInteractions } from '@/hooks/useArticleInteractions';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { type Article, articleCoordinate } from '@/lib/social/articles';
import { compactCount, contentWarning, timeAgo } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

interface Props { article: Article; hints?: readonly string[]; reader?: boolean }
const control = 'inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full px-2 text-sm font-medium text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

function ArticleComment({ event }: { event: NostrEvent }) {
  const warning = contentWarning(event);
  const [revealed, setRevealed] = useState(false);
  return (
    <li className="min-w-0 border-t py-3">
      <div className="flex items-center gap-2 text-sm">
        <Link to={`/${nip19.npubEncode(event.pubkey)}`} className="inline-flex min-w-0 items-center gap-2 rounded hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          <UserAvatar pubkey={event.pubkey} className="size-6 shrink-0" />
          <AuthorName pubkey={event.pubkey} className="truncate font-semibold" />
        </Link>
        <span className="shrink-0 text-muted-foreground">{timeAgo(event.created_at)}</span>
        <span className="ms-auto"><SocialBlockMenu pubkey={event.pubkey} /></span>
      </div>
      {warning && !revealed
        ? <Button size="sm" variant="outline" className="mt-2 max-w-full" onClick={() => setRevealed(true)}><bdi className="truncate">{warning}</bdi> · Show comment</Button>
        : <p dir="auto" className="mt-2 whitespace-pre-wrap wrap-anywhere">{event.content}</p>}
    </li>
  );
}

export function ArticleInteractions(props: Props) {
  const { user } = useCurrentUser();
  return <ArticleControls key={JSON.stringify([articleCoordinate(props.article), user?.pubkey])} {...props} />;
}

function ArticleControls({ article, hints = article.relays ?? [], reader = false }: Props) {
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
  const [pending, setPending] = useState('');
  const active = reader || near || quoting || !!zapEvent || !!pending;
  const actions = useArticleInteractions(article, hints, active);
  const { user, stats } = actions;
  const lock = useRef(false);
  const commentsId = useId();
  const quoteId = useId();
  const commentInput = useRef<HTMLTextAreaElement>(null);
  const canZap = !!actions.profileUrl;
  const loaded = active && !actions.loading;
  const count = (n: number) => loaded && n > 0 ? compactCount(n) : null;
  const signIn = () => {
    if (!user) toast({ title: 'Sign in to interact with this article' });
    return !!user;
  };
  async function run(name: string, task: () => Promise<unknown>) {
    if (lock.current || !signIn()) return;
    lock.current = true;
    setPending(name);
    try { await task(); }
    catch (error) { toast({ title: 'Could not ' + name, description: error instanceof Error ? error.message : undefined, variant: 'destructive' }); }
    finally { lock.current = false; setPending(''); }
  }
  const link = () => new URL(actions.url, window.location.origin).href;
  async function share(copy: boolean) {
    try {
      if (copy) {
        await navigator.clipboard.writeText(link());
        toast({ title: 'Article link copied' });
      } else await navigator.share({ title: article.title, url: link() });
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) toast({ title: copy ? 'Could not copy the link' : 'Could not share the article', variant: 'destructive' });
    }
  }

  return (
    <div ref={row} className="relative z-10 mt-3 min-w-0">
      <div role="group" aria-label="Article actions" className="flex flex-wrap items-center justify-between gap-1 border-t pt-1">
        <button type="button" className={control} aria-label={`Comments (${stats.comments.length})`} aria-expanded={showComments} aria-controls={commentsId}
          onClick={() => { if (reader) commentInput.current?.focus(); else setShowComments(!showComments); }}>
          <MessageCircle className="size-[18px]" />{count(stats.comments.length)}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={`Repost or quote (${stats.reposts} reposts, ${stats.quotes} quotes)`} className={cn(control, stats.reposted && 'text-emerald-700 dark:text-emerald-400')}>
              <Repeat2 className="size-[18px]" />{count(stats.reposts + stats.quotes)}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem disabled={!!pending || stats.reposted || !loaded} onSelect={() => void run('repost', actions.repost)}><Repeat2 /> {stats.reposted ? 'Reposted' : 'Repost article'}</DropdownMenuItem>
            <DropdownMenuItem disabled={!!pending} onSelect={() => signIn() && setQuoting(true)}><Quote /> Quote in a post</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <button type="button" className={cn(control, stats.myLikes.length > 0 && 'text-pink-700 dark:text-pink-400')} disabled={!!pending || !loaded}
          aria-label={`${stats.myLikes.length ? 'Unlike' : 'Like'} article (${stats.likes})`} aria-pressed={stats.myLikes.length > 0}
          onClick={() => void run(stats.myLikes.length ? 'unlike' : 'like', actions.toggleLike)}>
          <Heart className={cn('size-[18px]', stats.myLikes.length > 0 && 'fill-current')} />{count(stats.likes)}
        </button>
        <button type="button" className={cn(control, stats.zapped && 'text-amber-700 dark:text-amber-400')} disabled={!canZap}
          title={canZap ? 'Zap article' : 'This author has no Lightning address'} aria-label={`Zap article (${stats.zaps.length} verified zaps)`}
          onClick={() => signIn() && setZapEvent(article.event)}>
          <Zap className={cn('size-[18px]', stats.zapped && 'fill-current')} />{count(stats.zaps.length)}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={control} aria-label="Share article"><Share className="size-[18px]" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {typeof navigator.share === 'function' && <DropdownMenuItem onSelect={() => void share(false)}><Share /> Share article</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => void share(true)}><Copy /> Copy article link</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {stats.zaps.length > 0 && <ZapActivity zaps={stats.zaps} focus={reader} />}
      {showComments && (
        <section id={commentsId} aria-label="Article comments" className="mt-4 space-y-4">
          <h2 className="font-display text-xl font-bold">Comments</h2>
          {user ? <form className="space-y-2" onSubmit={e => {
            e.preventDefault();
            if (text.trim()) void run('comment', async () => { await actions.comment(text); setText(''); });
          }}>
            <Textarea ref={commentInput} aria-label="Write a comment" placeholder="Write a comment…" value={text} dir="auto" disabled={pending === 'comment'} onChange={e => setText(e.target.value)} />
            <Button size="sm" className="rounded-full" disabled={!text.trim() || !!pending}>{pending === 'comment' ? 'Posting…' : 'Post comment'}</Button>
          </form> : <div className="flex flex-wrap items-center gap-3"><span className="text-sm text-muted-foreground">Sign in to comment.</span><LoginArea /></div>}
          {stats.comments.length ? (
            <ul>{stats.comments.slice(0, limit).map(event => <ArticleComment key={event.id} event={event} />)}</ul>
          ) : <p role="status" className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{loaded ? 'No comments yet.' : 'Loading comments…'}</p>}
          {stats.comments.length > limit && <Button variant="outline" size="sm" onClick={() => setLimit(limit + 10)}>Show more comments</Button>}
        </section>
      )}
      <Dialog open={quoting} onOpenChange={open => { if (!lock.current) setQuoting(open); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Quote in a post</DialogTitle><DialogDescription dir="auto" className="line-clamp-2 wrap-anywhere">{article.title}</DialogDescription></DialogHeader>
          <DialogBody className="space-y-2">
            <Label htmlFor={quoteId}>Your post</Label>
            <Textarea id={quoteId} dir="auto" placeholder="Add your thoughts…" disabled={!!pending} value={quote} onChange={e => setQuote(e.target.value)} />
          </DialogBody>
          <DialogFooter><Button disabled={!!pending} className="rounded-full" onClick={() => void run('post quote', async () => {
            await actions.quote(quote); setQuote(''); setQuoting(false);
          })}>{pending === 'post quote' ? 'Posting…' : 'Post quote'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      {zapEvent && <ZapDialog pubkey={zapEvent.pubkey} event={zapEvent} open onOpenChange={open => { if (!open) setZapEvent(undefined); }} />}
    </div>
  );
}
