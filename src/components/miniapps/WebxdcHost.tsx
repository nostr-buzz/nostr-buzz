import { useQuery } from '@tanstack/react-query';
import { Lock, RotateCw } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';

import { BlobImage } from '@/components/media/BlobMedia';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useWebxdcRoom } from '@/hooks/useWebxdcRoom';
import { t } from '@/lib/i18n';
import { appData, keepAppData, prepareApp, readUpdate, type Webxdc } from '@/lib/social/webxdc';
import { lazy } from '@/lib/lazy';

const ComposeDialog = lazy(() => import('@/components/social/PostComposer').then((module) => ({ default: module.ComposeDialog })));
const MAX_FILE = 30 * 1024 * 1024;
/** A page that keeps leaving the app is stopped after this many tries. */
const MAX_RETURNS = 5;

/**
 * A small app of a stranger, in a frame without an origin: it reaches neither this app, its
 * storage nor the network. What it shares with other players goes through here, after a yes.
 */
export default function WebxdcHost({ app, onClose }: { app: Webxdc; onClose: () => void }) {
  const { user } = useCurrentUser();
  const author = useAuthor(user?.pubkey);
  const frame = useRef<HTMLIFrameElement>(null);
  const [round, setRound] = useState(0);
  const [returns, setReturns] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const loads = useRef(0);
  const [asked, setAsked] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [post, setPost] = useState<{ id: number; text: string; files: File[] }>();
  const page = useQuery({ queryKey: ['webxdc', app.hash], queryFn: ({ signal }) => prepareApp(app, signal), staleTime: 60_000, gcTime: 60_000, retry: 1 });

  const tell = useCallback((message: Record<string, unknown>) => frame.current?.contentWindow?.postMessage(message, '*'), []);
  const room = useWebxdcRoom(app.room, {
    sharing,
    onUpdates: useCallback((updates) => tell({ webxdc: 'updates', updates }), [tell]),
    onLive: useCallback((data) => tell({ webxdc: 'live', data }), [tell]),
  });
  const { updates, update, live, setJoined } = room;

  useEffect(() => {
    const ask = () => { if (app.room && user) setAsked(true); };
    const onMessage = ({ source, origin, data }: MessageEvent<unknown>) => {
      if (!source || source !== frame.current?.contentWindow || origin !== 'null' || !data || typeof data !== 'object') return;
      const message = data as Record<string, unknown>;
      switch (message.webxdc) {
        case 'ready': return tell({ webxdc: 'updates', updates: updates() });
        case 'storage': return keepAppData(app.hash, message.items);
        case 'update': { const next = readUpdate(message.update); if (next) { update(next); ask(); } return; }
        case 'join': setJoined(true); return ask();
        case 'leave': return setJoined(false);
        case 'live': if (message.data instanceof Uint8Array) live(message.data); return;
        case 'chat': {
          const given = message.file as { name?: unknown; blob?: unknown } | undefined;
          const file = given?.blob instanceof Blob && given.blob.size <= MAX_FILE ? new File([given.blob], String(given.name ?? 'file').replace(/[\\/:*?"<>|]/g, '-').slice(0, 100), { type: given.blob.type }) : undefined;
          const text = typeof message.text === 'string' ? message.text.slice(0, 5000) : '';
          const id = typeof message.id === 'number' ? message.id : 0;
          if (!user || (!text && !file)) return tell({ webxdc: 'answer', id, error: 'Not possible' });
          return setPost((now) => now ?? { id, text, files: file ? [file] : [] });
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [app.hash, app.room, user, tell, updates, update, live, setJoined]);

  const restart = () => { loads.current = 0; setLoaded(false); setJoined(false); setRound((value) => value + 1); };
  const onLoad = () => {
    loads.current++;
    if (loads.current === 1) return setLoaded(true);
    // It reloaded itself, or went to another page: either way it starts again from its own first page.
    setReturns((value) => value + 1);
    restart();
  };
  const stopped = returns >= MAX_RETURNS;
  const failed = page.isError || stopped;
  const name = author.data?.metadata?.name?.slice(0, 60);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent flush className="h-[calc(100dvh-1rem)] gap-0 sm:h-[min(48rem,calc(100dvh-4rem))] sm:max-w-2xl" onOpenAutoFocus={(event) => event.preventDefault()}>
        <header className="flex shrink-0 items-center gap-3 border-b py-2 ps-3 pe-12">
          {app.image && <BlobImage src={app.image} variant="avatar" className="size-9 shrink-0 overflow-hidden rounded-lg" imgClassName="size-full object-cover" fallback={<span className="size-full bg-muted" />} />}
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-base"><bdi>{app.name}</bdi></DialogTitle>
            <DialogDescription className="flex items-center gap-1 truncate text-xs"><Lock className="size-3 shrink-0" aria-hidden="true" /> {t('Closed off from the internet')}</DialogDescription>
          </div>
          <Button variant="ghost" size="icon" className="size-9 shrink-0 rounded-full pointer-coarse:size-11" aria-label={t('Reload')} onClick={() => { setReturns(0); if (page.isError) void page.refetch(); restart(); }}><RotateCw /></Button>
        </header>
        <div className="relative min-h-0 flex-1 bg-white">
          {!loaded && !failed && <Skeleton className="absolute inset-0 rounded-none" aria-label={t('Loading')} />}
          {failed && <p role="alert" className="absolute inset-0 grid place-items-center bg-background px-8 text-center text-muted-foreground">{t('Could not open this app.')}</p>}
          {page.data && room.ready && !failed && !author.isLoading && (
            <AppFrame key={round} ref={frame} src={page.data} title={app.name} onLoad={onLoad}
              start={() => JSON.stringify({ selfAddr: user ? nip19.npubEncode(user.pubkey) : 'guest', selfName: name || t('Guest'), storage: appData(app.hash) })} />
          )}
        </div>
        {asked && !sharing && !declined && (
          <div role="region" aria-label={t('Play together')} className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-amber-50 px-3 py-2 dark:bg-amber-400/10">
            <p className="min-w-0 flex-1 text-sm">{t('Share what you do here with other players? It is public.')}</p>
            <Button size="sm" variant="ghost" className="rounded-full pointer-coarse:h-11" onClick={() => setDeclined(true)}>{t('Not now')}</Button>
            <Button size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => setSharing(true)}>{t('Share')}</Button>
          </div>
        )}
      </DialogContent>
      {post && (
        <Suspense fallback={null}>
          <ComposeDialog open initialText={post.text} initialFiles={post.files} onOpenChange={(open) => { if (!open) { tell({ webxdc: 'answer', id: post.id }); setPost(undefined); } }} />
        </Suspense>
      )}
    </Dialog>
  );
}

/** The frame. What the app starts with travels in the window's name, fixed when it opens. */
function AppFrame({ start, title, ...props }: { start: () => string; title: string } & React.ComponentProps<'iframe'>) {
  const [name] = useState(start);
  return <iframe {...props} name={name} title={title} sandbox="allow-scripts allow-forms allow-pointer-lock" allow="autoplay; fullscreen; gamepad" referrerPolicy="no-referrer" className="absolute inset-0 size-full border-0" />;
}
