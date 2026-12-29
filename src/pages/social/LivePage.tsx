import { ProfileLink } from '@/components/ProfileLink';
import { ScrollArea } from '@/components/ui/scroll-area';
import { HeaderBack } from '@/components/HeaderBack';
import { StreamCardsSkeleton as CardsSkeleton } from '@/components/loading/ContentSkeletons';
import { useSeoMeta } from '@unhead/react';
import { Eye, Link2, Loader2, Plus, Radio, RotateCcw, SendHorizontal, Video, Zap } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { LoginArea } from '@/components/auth/LoginArea';
import { MessageText } from '@/components/chat/MessageText';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { BroadcastCamera } from '@/components/social/BroadcastCamera';
import { FeedEmpty } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { ZapDialog } from '@/components/social/ZapDialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { HeaderAction } from '@/components/HeaderAction';
import { useDiscardPrompt } from '@/components/DiscardPrompt';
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
import { attachVideoSource, isHls } from '@/lib/media/hls';
import { canBroadcast, openCamera, setBroadcastStream, startBroadcast, stopBroadcast, useBroadcast } from '@/lib/social/broadcast';
import { type LiveStream, liveRoute } from '@/lib/social/live';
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
    <span aria-hidden="true" className="grid size-full place-items-center bg-amber-400 text-stone-900">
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

/** Live streams on Nostr (NIP-53): watch, chat and zap. */
export function LivePage() {
  const { user } = useCurrentUser();
  const streams = useLiveStreams();
  const [starting, setStarting] = useState(false);
  useSeoMeta({ title: t('Live · nostr.buzz'), description: t('Live streams on Nostr.') });
  const lists = streams.lists;

  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Live')}</h1>
          {user && <HeaderAction icon={Plus} label={t('Go live')} onClick={() => setStarting(true)} />}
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
  const { user } = useCurrentUser();
  const broadcast = useBroadcast();
  // Already live from here: a second stream can only come from another app.
  const [own] = useState(() => canBroadcast() && broadcast.phase === 'off');
  const [from, setFrom] = useState<'camera' | 'link'>(own ? 'camera' : 'link');
  const [cameraError, setCameraError] = useState('');
  const [starting, setStarting] = useState(false);
  const camera = from === 'camera';
  const busy = starting || goLive.isPending;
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
  const ready = !!title.trim() && (camera ? broadcast.phase === 'preview' : !!streaming) && (!image.trim() || !!cover);
  const discard = useDiscardPrompt([title, link, about, image, tags].some(value => value.trim()), () => {
    if (own) stopBroadcast();
    onOpenChange(false);
  });

  const turnOn = () => {
    setCameraError('');
    openCamera().catch((error: Error) => setCameraError(error.message));
  };
  useEffect(() => {
    if (own) openCamera().catch((error: Error) => setCameraError(error.message));
  }, [own]);

  const choose = (next: 'camera' | 'link') => {
    if (next === from) return;
    setFrom(next);
    if (next === 'camera') turnOn();
    else stopBroadcast();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || !user || busy) return;
    const hashtags = [...new Set(tags.split(/[\s,#]+/).map((tag) => tag.trim().toLowerCase()).filter((tag) => /^[\p{L}\p{N}_-]{1,40}$/u.test(tag)))].slice(0, 8);
    setStarting(true);
    try {
      const address = camera ? await startBroadcast(user.signer) : streaming;
      if (!address) return;
      const stream = await goLive.mutateAsync({ title: title.trim(), summary: about.trim(), image: cover, streaming: address, hashtags });
      if (camera) setBroadcastStream(stream);
      onOpenChange(false);
      navigate(liveRoute(stream));
    } catch (error) {
      toast({ title: t("Couldn't go live"), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      // Sent, but announced to nobody: off again, with the camera back for another try.
      if (camera) {
        stopBroadcast();
        turnOn();
      }
    } finally {
      setStarting(false);
    }
  };

  return (
    <>
    <Dialog open onOpenChange={open => { if (!open && !busy) discard.close(); }}>
      <DialogContent>
        <form onSubmit={(event) => void submit(event)} className="contents">
          <DialogHeader>
            <DialogTitle>{t('Go live')}</DialogTitle>
            <DialogDescription>{camera ? t('Up to 3 hours. Nothing is recorded.') : t('Stream from OBS or any app that gives an HLS link (.m3u8).')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {own && (
              <div role="group" aria-label={t('Stream from')} className="grid grid-cols-2 gap-2">
                <Button type="button" variant={camera ? 'default' : 'outline'} aria-pressed={camera} disabled={busy} onClick={() => choose('camera')}><Video aria-hidden="true" /> {t('This device')}</Button>
                <Button type="button" variant={camera ? 'outline' : 'default'} aria-pressed={!camera} disabled={busy} onClick={() => choose('link')}><Link2 aria-hidden="true" /> {t('Another app')}</Button>
              </div>
            )}
            {camera && (cameraError ? (
              <div role="alert" className="grid aspect-video place-items-center rounded-2xl bg-muted p-6 text-center">
                <div>
                  <p>{cameraError}</p>
                  <Button type="button" variant="outline" size="sm" className="mt-3 rounded-full" onClick={turnOn}><RotateCcw aria-hidden="true" /> {t('Try again')}</Button>
                </div>
              </div>
            ) : <BroadcastCamera className="rounded-2xl" />)}
            <div className="space-y-2">
              <Label htmlFor={ids.title}>{t('Title')}</Label>
              <Input id={ids.title} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required dir="auto" />
            </div>
            {!camera && <div className="space-y-2">
              <Label htmlFor={ids.link}>{t('Stream link')}</Label>
              <Input id={ids.link} value={link} onChange={(event) => setLink(event.target.value)} inputMode="url" dir="ltr" required
                placeholder="https://…/live.m3u8" aria-invalid={!!link.trim() && !streaming} />
              {!!link.trim() && !streaming && <p className="text-sm text-destructive">{t('Use an https link.')}</p>}
              {!!streaming && !isHls(streaming) && <p className="text-sm text-muted-foreground">{t('Not an .m3u8 link. It may not play everywhere.')}</p>}
            </div>}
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
            <Button type="button" variant="outline" disabled={busy} onClick={discard.close}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!ready || busy}>
              {busy ? <Loader2 className="motion-safe:animate-spin" /> : <Radio aria-hidden="true" />} {t('Go live')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    {discard.prompt}
    </>
  );
}

/* ---------- one stream ---------- */

/** Plays an HLS stream (hls.js, loaded only then) or a file the browser plays itself. */
function StreamPlayer({ src, poster, live }: { src: string; poster?: string; live: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    return attachVideoSource(element, src, { live, onFatal: () => setFailed(true) });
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
  const broadcast = useBroadcast();
  if (stream.status === 'live' && broadcast.watch && broadcast.watch === stream.streaming) return <BroadcastCamera />;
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
          <HeaderBack to="/social/live" label={t('Back to live streams')} />
          <h1 dir="auto" className="min-w-0 truncate font-display text-lg font-bold">{stream?.title || t('Live')}</h1>
        </div>
      </SocialHeader>
      {query.isPending ? (
        <div role="group" aria-busy="true" aria-label={t('Loading stream')} className="motion-reduce:[&_*]:animate-none">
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
          <ProfileLink pubkey={stream.host} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <UserAvatar pubkey={stream.host} className="size-11 shrink-0" />
            <span className="min-w-0">
              <AuthorName pubkey={stream.host} className="block truncate font-semibold" />
              {!stream.hostConfirmed && <span className="block truncate text-xs text-muted-foreground">{t('Posted by')} <AuthorName pubkey={stream.author} /></span>}
            </span>
          </ProfileLink>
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
  const broadcast = useBroadcast();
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
          <AlertDialogAction onClick={() => {
            if (broadcast.watch && broadcast.watch === stream.streaming) stopBroadcast();
            end.mutate(undefined, {
            onError: (error) => toast({ title: t("Couldn't end it"), description: error.message, variant: 'destructive' }),
            });
          }}>{t('End stream')}</AlertDialogAction>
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
      <ScrollArea asChild>
        <div ref={box} onScroll={(event) => {
          const element = event.currentTarget;
          pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
        }} role="log" aria-live="polite" className="h-[min(28rem,55dvh)] overscroll-contain pb-2">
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
      </ScrollArea>
      <div className="over-dock sticky bottom-0 z-10 border-t bg-card/95 px-3 py-2 backdrop-blur sm:px-4">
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
        {send.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <SendHorizontal />}
      </Button>
    </form>
  );
}
