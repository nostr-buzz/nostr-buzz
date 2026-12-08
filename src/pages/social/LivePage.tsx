import { useSeoMeta } from '@unhead/react';
import { ArrowLeft, Eye, Loader2, Plus, Radio, RotateCcw, SendHorizontal, Zap } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { LoginArea } from '@/components/auth/LoginArea';
import { MessageText } from '@/components/chat/MessageText';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { ZapDialog } from '@/components/social/ZapDialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import {
  type ChatItem, useEndStream, useGoLive, useKeepStreamLive, useLiveChat, useLiveStream, useLiveStreams, useSendLiveChat,
} from '@/hooks/useLive';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import { isHls, type LiveStream, liveRoute } from '@/lib/social/live';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';
import { formatSats } from '@/lib/zap';

const number = (value: number) => new Intl.NumberFormat(locale()).format(value);

function LiveBadge({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-md bg-red-600 px-2 py-0.5 text-xs font-bold tracking-wide text-white uppercase', className)}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-white motion-safe:animate-pulse" />
      {t('Live')}
    </span>
  );
}

function Cover({ stream, className }: { stream: LiveStream; className?: string }) {
  const glyph = (
    <span aria-hidden="true" className="grid size-full place-items-center bg-linear-to-br from-amber-300 to-amber-500 text-stone-900">
      <Radio className="size-10" />
    </span>
  );
  return (
    <div className={cn('relative aspect-video overflow-hidden rounded-2xl bg-muted', className)}>
      {stream.image ? <BlobImage src={stream.image} className="size-full" fallback={glyph} /> : glyph}
    </div>
  );
}

function StreamCard({ stream }: { stream: LiveStream }) {
  return (
    <li>
      <Link to={liveRoute(stream)}
        className="group block rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
        <div className="relative">
          <Cover stream={stream} className="transition-transform motion-safe:group-hover:scale-[1.01]" />
          <span className="absolute start-2 top-2">
            {stream.status === 'live' ? <LiveBadge /> : (
              <span className="rounded-md bg-black/70 px-2 py-0.5 text-xs font-semibold text-white">{t('Replay')}</span>
            )}
          </span>
          {stream.status === 'live' && stream.viewers !== undefined && (
            <span className="absolute end-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-2 py-0.5 text-xs font-semibold text-white tabular-nums">
              <Eye aria-hidden="true" className="size-3.5" />
              <span className="sr-only">{t('Watching')}</span>
              {number(stream.viewers)}
            </span>
          )}
        </div>
        <div className="mt-2 flex gap-3">
          <UserAvatar pubkey={stream.host} className="size-9 shrink-0" />
          <div className="min-w-0">
            <p dir="auto" className="line-clamp-2 font-semibold group-hover:underline">{stream.title}</p>
            <AuthorName pubkey={stream.host} className="block truncate text-sm text-muted-foreground" />
          </div>
        </div>
      </Link>
    </li>
  );
}

function UpcomingLine({ stream }: { stream: LiveStream }) {
  return (
    <li className="border-b">
      <Link to={liveRoute(stream)}
        className="flex items-center gap-4 px-4 py-3 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6">
        <Cover stream={stream} className="w-28 shrink-0 rounded-xl" />
        <span className="min-w-0 flex-1">
          <span dir="auto" className="line-clamp-2 font-semibold">{stream.title}</span>
          <AuthorName pubkey={stream.host} className="block truncate text-sm text-muted-foreground" />
          {stream.starts && <RelativeTime seconds={stream.starts} interactive={false} className="text-xs text-amber-700 dark:text-amber-400" />}
        </span>
      </Link>
    </li>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="px-4 pt-5 pb-3 text-sm font-semibold text-muted-foreground sm:px-6">{title}</h2>
      {children}
    </section>
  );
}

function CardsSkeleton() {
  return (
    <div aria-busy="true" aria-label={t('Loading streams')} className="grid gap-6 px-4 pt-5 sm:grid-cols-2 sm:px-6 motion-reduce:[&_*]:animate-none">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} aria-hidden="true">
          <Skeleton className="aspect-video rounded-2xl" />
          <div className="mt-2 flex gap-3"><Skeleton className="size-9 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3 w-1/3" /></div></div>
        </div>
      ))}
    </div>
  );
}

/** Live streams on Nostr (NIP-53): watch, chat and zap. */
export function LivePage() {
  const { user } = useCurrentUser();
  const streams = useLiveStreams();
  const [starting, setStarting] = useState(false);
  useSeoMeta({ title: t('Live · nostr.buzz'), description: t('Live streams on Nostr.') });
  const lists = streams.lists;

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="font-display text-xl font-bold">{t('Live')}</h1>
          {user && <Button className="rounded-full" onClick={() => setStarting(true)}><Plus aria-hidden="true" /> {t('Go live')}</Button>}
        </div>
      </SocialHeader>

      {!lists ? (streams.isError ? <FeedEmpty>{t("Couldn't load streams.")}</FeedEmpty> : <CardsSkeleton />) : (
        <div className="pb-8">
          <Section title={t('Live now')}>
            {lists.live.length ? (
              <ul className="grid gap-6 px-4 sm:grid-cols-2 sm:px-6">{lists.live.map((stream) => <StreamCard key={stream.coordinate} stream={stream} />)}</ul>
            ) : <FeedEmpty>{t('No one is live right now.')}</FeedEmpty>}
          </Section>
          {lists.upcoming.length > 0 && (
            <Section title={t('Coming up')}>
              <ul className="border-t">{lists.upcoming.map((stream) => <UpcomingLine key={stream.coordinate} stream={stream} />)}</ul>
            </Section>
          )}
          {lists.replays.length > 0 && (
            <Section title={t('Replays')}>
              <ul className="grid gap-6 px-4 sm:grid-cols-2 sm:px-6">{lists.replays.map((stream) => <StreamCard key={stream.coordinate} stream={stream} />)}</ul>
            </Section>
          )}
        </div>
      )}
      {starting && <GoLiveDialog onOpenChange={setStarting} />}
    </>
  );
}

function GoLiveDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const goLive = useGoLive();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [link, setLink] = useState('');
  const [about, setAbout] = useState('');
  const [image, setImage] = useState('');
  const [tags, setTags] = useState('');
  const ids = { title: useId(), link: useId(), about: useId(), image: useId(), tags: useId() };
  const streaming = sanitizeUrl(link);
  const cover = image.trim() ? sanitizeUrl(image) : undefined;
  const ready = !!title.trim() && !!streaming && (!image.trim() || !!cover);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || !streaming) return;
    const hashtags = [...new Set(tags.split(/[\s,#]+/).map((tag) => tag.trim().toLowerCase()).filter((tag) => /^[\p{L}\p{N}_-]{1,40}$/u.test(tag)))].slice(0, 8);
    goLive.mutate({ title: title.trim(), summary: about.trim(), image: cover, streaming, hashtags }, {
      onSuccess: (stream) => {
        onOpenChange(false);
        navigate(liveRoute(stream));
      },
      onError: (error) => toast({ title: t("Couldn't go live"), description: error.message, variant: 'destructive' }),
    });
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t('Go live')}</DialogTitle>
            <DialogDescription>{t('Stream from OBS or any app that gives an HLS link (.m3u8).')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={ids.title}>{t('Title')}</Label>
              <Input id={ids.title} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required dir="auto" />
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.link}>{t('Stream link')}</Label>
              <Input id={ids.link} value={link} onChange={(event) => setLink(event.target.value)} inputMode="url" dir="ltr" required
                placeholder="https://…/live.m3u8" aria-invalid={!!link.trim() && !streaming} />
              {!!link.trim() && !streaming && <p className="text-sm text-destructive">{t('Use an https link.')}</p>}
              {!!streaming && !isHls(streaming) && <p className="text-sm text-muted-foreground">{t('Not an .m3u8 link. It may not play everywhere.')}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.about}>{t('About')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Textarea id={ids.about} value={about} onChange={(event) => setAbout(event.target.value)} maxLength={1000} rows={2} dir="auto" />
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.image}>{t('Cover image link')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Input id={ids.image} value={image} onChange={(event) => setImage(event.target.value)} inputMode="url" dir="ltr" aria-invalid={!!image.trim() && !cover} />
            </div>
            <div className="space-y-2">
              <Label htmlFor={ids.tags}>{t('Tags')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Input id={ids.tags} value={tags} onChange={(event) => setTags(event.target.value)} placeholder="music, bitcoin" dir="auto" />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!ready || goLive.isPending}>
              {goLive.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Radio aria-hidden="true" />} {t('Go live')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- one stream ---------- */

type HlsError = { fatal: boolean; type: string };

/** Plays an HLS stream (hls.js, loaded only here) or a file the browser plays itself. */
function StreamPlayer({ src, poster, live }: { src: string; poster?: string; live: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;
    if (isHls(src) && !element.canPlayType('application/vnd.apple.mpegurl')) {
      import('hls.js/light').then(({ default: Hls }) => {
        if (cancelled) return;
        if (!Hls.isSupported()) {
          setFailed(true);
          return;
        }
        // No worker: the CSP keeps scripts to this site, and blob workers are scripts.
        const hls = new Hls({ enableWorker: false, lowLatencyMode: live, backBufferLength: 30 });
        let retries = 0;
        hls.on(Hls.Events.ERROR, (_event: unknown, data: HlsError) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retries++ < 3) hls.startLoad();
          else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && retries++ < 3) hls.recoverMediaError();
          else setFailed(true);
        });
        hls.loadSource(src);
        hls.attachMedia(element);
        destroy = () => hls.destroy();
      }, () => {
        if (!cancelled) setFailed(true);
      });
    } else {
      element.src = src;
    }
    return () => {
      cancelled = true;
      destroy?.();
      element.removeAttribute('src');
      element.load();
    };
  }, [src, live, attempt]);

  return (
    <div className="relative aspect-video w-full overflow-hidden bg-black">
      <video ref={video} controls playsInline preload="metadata" poster={poster} onError={() => setFailed(true)}
        aria-label={t('Stream')} className="size-full object-contain" />
      {failed && (
        <div role="alert" className="absolute inset-0 grid place-items-center bg-black/80 p-6 text-center text-white">
          <div>
            <p>{live ? t("Can't play the stream right now.") : t("Can't play this video.")}</p>
            <Button variant="secondary" size="sm" className="mt-3 rounded-full" onClick={() => {
              setFailed(false);
              setAttempt((count) => count + 1);
            }}><RotateCcw aria-hidden="true" /> {t('Try again')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function StreamScreen({ stream }: { stream: LiveStream }) {
  const source = stream.status === 'live' ? stream.streaming : stream.status === 'ended' ? stream.recording : undefined;
  if (source) return <StreamPlayer key={source} src={source} poster={stream.image} live={stream.status === 'live'} />;
  return (
    <div className="relative aspect-video w-full overflow-hidden bg-black text-white">
      {stream.image && <BlobImage src={stream.image} className="absolute inset-0 size-full opacity-40" />}
      <div className="relative grid size-full place-items-center p-6 text-center">
        <div>
          <Radio aria-hidden="true" className="mx-auto size-10" />
          <p className="mt-2 font-semibold">
            {stream.status === 'planned' ? t('Not started yet') : t('This stream has ended.')}
          </p>
          {stream.status === 'planned' && stream.starts && <RelativeTime seconds={stream.starts} className="text-sm text-white/80" />}
        </div>
      </div>
    </div>
  );
}

export function LiveStreamPage({ pubkey, identifier, relays }: { pubkey: string; identifier: string; relays?: string[] }) {
  const query = useLiveStream(pubkey, identifier, relays);
  const stream = query.data ?? undefined;
  useSeoMeta({ title: stream?.title ? tf('{title} · Live', { title: stream.title }) : t('Live · nostr.buzz') });

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center gap-2 px-2 sm:px-4">
          <Button asChild variant="ghost" size="icon" className="rounded-full">
            <Link to="/social/live" aria-label={t('Back to live streams')}><ArrowLeft className="rtl:rotate-180" /></Link>
          </Button>
          <h1 dir="auto" className="min-w-0 truncate font-display text-lg font-bold">{stream?.title || t('Live')}</h1>
        </div>
      </SocialHeader>
      {query.isPending ? (
        <div aria-busy="true" aria-label={t('Loading stream')} className="motion-reduce:[&_*]:animate-none">
          <Skeleton className="aspect-video rounded-none" />
          <div className="space-y-2 p-4 sm:px-6"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-4 w-1/3" /></div>
        </div>
      ) : !stream ? (
        <FeedEmpty>{query.isError ? t("Couldn't load the stream.") : t('Stream not found.')}</FeedEmpty>
      ) : (
        <StreamView stream={stream} />
      )}
    </>
  );
}

function StreamView({ stream }: { stream: LiveStream }) {
  const { user } = useCurrentUser();
  const chat = useLiveChat(stream);
  const [zapping, setZapping] = useState(false);
  const mine = user?.pubkey === stream.author;
  useKeepStreamLive(stream);

  return (
    <>
      <StreamScreen stream={stream} />
      <div className="space-y-3 px-4 py-4 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          {stream.status === 'live' ? <LiveBadge /> : stream.status === 'ended' ? <span className="font-semibold">{t('Ended')}</span> : <span className="font-semibold text-amber-700 dark:text-amber-400">{t('Coming up')}</span>}
          {stream.status === 'live' && stream.viewers !== undefined && (
            <span className="inline-flex items-center gap-1 tabular-nums"><Eye aria-hidden="true" className="size-4" />{tf('{count} watching', { count: number(stream.viewers) })}</span>
          )}
          {chat.total > 0 && (
            <span className="inline-flex items-center gap-1 tabular-nums text-amber-700 dark:text-amber-400"><Zap aria-hidden="true" className="size-4 fill-current" />{tf('{sats} sats', { sats: formatSats(chat.total) })}</span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <Link to={`/${nip19.npubEncode(stream.host)}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <UserAvatar pubkey={stream.host} className="size-11 shrink-0" />
            <span className="min-w-0">
              <AuthorName pubkey={stream.host} className="block truncate font-semibold" />
              {!stream.hostConfirmed && <span className="block truncate text-xs text-muted-foreground">{t('Posted by')} <AuthorName pubkey={stream.author} /></span>}
            </span>
          </Link>
          {user && user.pubkey !== stream.host && (
            <Button className="shrink-0 rounded-full" onClick={() => setZapping(true)}><Zap aria-hidden="true" className="fill-current" /> {t('Zap')}</Button>
          )}
          {mine && stream.status === 'live' && <EndStreamButton stream={stream} />}
        </div>
        {stream.summary && <p dir="auto" className="text-sm whitespace-pre-line">{stream.summary}</p>}
        {stream.hashtags.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label={t('Tags')}>
            {stream.hashtags.map((tag) => <li key={tag} className="rounded-full bg-muted px-3 py-1 text-xs font-medium">#{tag}</li>)}
          </ul>
        )}
      </div>
      <LiveChat stream={stream} items={chat.items} loading={chat.isLoading} />
      <ZapDialog pubkey={stream.host} event={stream.event} open={zapping} onOpenChange={setZapping} />
    </>
  );
}

function EndStreamButton({ stream }: { stream: LiveStream }) {
  const end = useEndStream(stream);
  const { toast } = useToast();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" className="shrink-0 rounded-full" disabled={end.isPending}>
          {end.isPending && <Loader2 className="motion-safe:animate-spin" />}{t('End stream')}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('End the stream?')}</AlertDialogTitle>
          <AlertDialogDescription>{t('It shows as ended for everyone.')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => end.mutate(undefined, {
            onError: (error) => toast({ title: t("Couldn't end it"), description: error.message, variant: 'destructive' }),
          })}>{t('End stream')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function LiveChat({ stream, items, loading }: { stream: LiveStream; items: ChatItem[]; loading: boolean }) {
  const { user } = useCurrentUser();
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  // Follow new messages while the reader is at the bottom; leave them be while they scroll back.
  useLayoutEffect(() => {
    const element = box.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [items.length]);

  return (
    <section aria-label={t('Live chat')} className="border-t">
      <h2 className="px-4 pt-3 pb-2 text-sm font-semibold text-muted-foreground sm:px-6">{t('Live chat')}</h2>
      <div ref={box} onScroll={(event) => {
        const element = event.currentTarget;
        pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
      }} role="log" aria-live="polite" className="h-[min(28rem,55dvh)] overflow-y-auto overscroll-contain pb-2">
        {loading && !items.length ? (
          <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground sm:px-6">{t('Loading')}</p>
        ) : !items.length ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground sm:px-6">{t('No messages yet. Say hi!')}</p>
        ) : (
          <ol>
            {items.map((item) => item.type === 'zap' ? <ZapLine key={item.id} item={item} /> : <ChatLine key={item.id} item={item} />)}
          </ol>
        )}
      </div>
      <div className="sticky bottom-[calc(var(--safe-bottom)+4.75rem)] z-10 border-t bg-card/95 px-3 py-2 backdrop-blur sm:px-4 md:bottom-0">
        {user ? <ChatComposer stream={stream} /> : <div className="flex justify-center py-1"><LoginArea /></div>}
      </div>
    </section>
  );
}

function ChatLine({ item }: { item: Extract<ChatItem, { type: 'message' }> }) {
  return (
    <li className="flex gap-2.5 px-4 py-1.5 sm:px-6">
      <UserAvatar pubkey={item.event.pubkey} className="size-7 shrink-0" />
      <div className="min-w-0 flex-1 text-sm">
        <AuthorName pubkey={item.event.pubkey} className="me-1.5 font-semibold" />
        <MessageText content={item.event.content} emojiTags={item.event.tags} previews={false} compact className="inline wrap-anywhere" />
      </div>
    </li>
  );
}

function ZapLine({ item }: { item: Extract<ChatItem, { type: 'zap' }> }) {
  const { zap } = item;
  return (
    <li className="mx-3 my-1.5 flex gap-2.5 rounded-xl bg-amber-400/15 px-3 py-2 sm:mx-5">
      <Zap aria-hidden="true" className="mt-0.5 size-4 shrink-0 fill-amber-500 text-amber-500" />
      <div className="min-w-0 flex-1 text-sm">
        <p>
          {zap.anonymous || !zap.actor ? <span className="font-semibold">{t('Someone')}</span> : <AuthorName pubkey={zap.actor} className="font-semibold" />}
          {' '}{tf('zapped {sats} sats', { sats: number(zap.sats) })}
        </p>
        {zap.comment && <p dir="auto" className="wrap-anywhere">{zap.comment}</p>}
      </div>
    </li>
  );
}

function ChatComposer({ stream }: { stream: LiveStream }) {
  const send = useSendLiveChat(stream);
  const { toast } = useToast();
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const content = text.trim();
    if (!content || send.isPending) return;
    send.mutate(content, {
      onSuccess: () => {
        setText('');
        box.current?.focus();
      },
      onError: (error) => toast({ title: t("Couldn't send"), description: error.message, variant: 'destructive' }),
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form onSubmit={submit} className="flex items-end gap-2">
      <Textarea ref={box} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} rows={1} dir="auto"
        placeholder={t('Say something')} aria-label={t('Message')} maxLength={2000}
        className="max-h-32 min-h-11 resize-none rounded-3xl py-2.5 field-sizing-content" />
      <Button type="submit" size="icon" className="size-11 shrink-0 rounded-full" disabled={!text.trim() || send.isPending} aria-label={t('Send')}>
        {send.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <SendHorizontal className="rtl:rotate-180" />}
      </Button>
    </form>
  );
}
