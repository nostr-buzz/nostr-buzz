import { useNostr } from '@nostrify/react';
import { ExternalLink, Loader2, Lock, RotateCw, Send } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { MiniAppIcon } from '@/components/miniapps/MiniAppIcon';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import {
  allow, appHost, appOrigin, appReply, type AppRequest, isAllowed, maySign, type MiniApp, parseAppRequest, rememberApp, replacesData,
} from '@/lib/miniapps';

type SignRequest = Extract<AppRequest, { kind: 'sign-event' | 'sign-publish' }>;

/**
 * A mini app, running in a frame of its own. It can ask for the user's public profile (once,
 * with their yes) and for events to be signed (each one shown first). It never gets the key.
 */
export default function MiniAppHost({ app, onClose, onShare, onInsert }: {
  app: MiniApp;
  onClose: () => void;
  /** Send this mini app to the chat it was opened from. */
  onShare?: () => Promise<void>;
  /** Text a tool hands back, for the message being written. */
  onInsert?: (text: string) => void;
}) {
  const { user } = useCurrentUser();
  const { nostr } = useNostr();
  const { toast } = useToast();
  const author = useAuthor(user?.pubkey);
  const origin = appOrigin(app.url);
  const host = appHost(app.url);
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [round, setRound] = useState(0);
  const [allowed, setAllowed] = useState(() => !!user && !!origin && isAllowed(user.pubkey, origin));
  /** The app asked who the user is and has not been told yet. */
  const [asked, setAsked] = useState(false);
  const [signing, setSigning] = useState<SignRequest>();
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => rememberApp(app), [app]);

  const post = useCallback((message: ReturnType<typeof appReply>) => {
    if (origin) frame.current?.contentWindow?.postMessage(message, origin);
  }, [origin]);

  const metadata = author.data?.metadata;
  const sendProfile = useCallback(() => {
    if (!user) return;
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    post(appReply('user-metadata', {
      user: {
        pubkey: user.pubkey,
        display_name: text(metadata?.display_name) || text(metadata?.name),
        name: text(metadata?.name),
        picture: text(metadata?.picture),
        banner: text(metadata?.banner),
        nip05: text(metadata?.nip05),
        lud16: text(metadata?.lud16),
        lud06: text(metadata?.lud06),
        website: text(metadata?.website),
      },
      host_origin: location.origin,
    }));
  }, [user, metadata, post]);

  // What the page asks for. Only the frame itself, from the origin that was opened, is heard.
  const state = useRef({ allowed, signing, sendProfile, onInsert, onClose });
  useEffect(() => {
    state.current = { allowed, signing, sendProfile, onInsert, onClose };
  });
  useEffect(() => {
    if (!origin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      const request = parseAppRequest(event.data);
      if (!request) return;
      const now = state.current;
      if (request.kind === 'app-loaded') {
        if (now.allowed) now.sendProfile();
        else setAsked(true);
      } else if (request.kind === 'custom-data') {
        if (!now.onInsert) return;
        now.onInsert(request.text);
        now.onClose();
      } else if (request.kind === 'payment-request') {
        post(appReply('err-msg', 'Payments are not available here.'));
      } else if (!user) {
        post(appReply('err-msg', 'Not signed in.'));
      } else if (!maySign(request.template.kind)) {
        post(appReply('err-msg', 'This kind of event cannot be signed from a mini app.'));
      } else if (now.signing) {
        post(appReply('err-msg', 'Another request is waiting.'));
      } else {
        setSigning(request);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [origin, post, user]);

  const share = () => {
    if (!user || !origin) return;
    allow(user.pubkey, origin);
    setAllowed(true);
    setAsked(false);
    sendProfile();
  };

  const decline = () => {
    setSigning(undefined);
    post(appReply('err-msg', 'The user declined.'));
  };

  const sign = async () => {
    if (!user || !signing || busy) return;
    setBusy(true);
    try {
      const event = await user.signer.signEvent({ ...signing.template, created_at: Math.floor(Date.now() / 1000) });
      if (signing.kind === 'sign-publish') await nostr.event(event, { signal: AbortSignal.timeout(10_000) });
      post(appReply('nostr-event', { event, status: 'success' }));
      setSigning(undefined);
    } catch (error) {
      post(appReply('err-msg', 'Could not sign.'));
      setSigning(undefined);
      toast({ title: t("Couldn't sign it"), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const sendToChat = async () => {
    if (!onShare || sharing) return;
    setSharing(true);
    try {
      await onShare();
      toast({ title: t('Sent to the chat') });
    } catch (error) {
      toast({ title: t("Couldn't send it"), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setSharing(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent flush className="h-[calc(100dvh-1rem)] gap-0 sm:h-[min(48rem,calc(100dvh-4rem))] sm:max-w-2xl">
        <header className="flex shrink-0 items-center gap-3 border-b py-2 ps-3 pe-12">
          <MiniAppIcon icon={app.icon} className="size-9" />
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-base">{app.title}</DialogTitle>
            <DialogDescription className="flex items-center gap-1 truncate text-xs" dir="ltr">
              <Lock className="size-3 shrink-0" aria-hidden="true" /> <span className="truncate">{host}</span>
            </DialogDescription>
          </div>
          {onShare && (
            <Button variant="ghost" size="icon" className="size-9 shrink-0 rounded-full" aria-label={t('Send to chat')} title={t('Send to chat')} disabled={sharing} onClick={() => void sendToChat()}>
              {sharing ? <Loader2 className="animate-spin" /> : <Send />}
            </Button>
          )}
          <Button variant="ghost" size="icon" className="size-9 shrink-0 rounded-full" aria-label={t('Reload')} title={t('Reload')}
            onClick={() => { setLoaded(false); setRound((value) => value + 1); }}>
            <RotateCw />
          </Button>
          <Button asChild variant="ghost" size="icon" className="size-9 shrink-0 rounded-full">
            <a href={app.url} target="_blank" rel="noopener noreferrer" aria-label={t('Open in browser')} title={t('Open in browser')}><ExternalLink /></a>
          </Button>
        </header>

        <div className="relative min-h-0 flex-1 bg-white">
          {!loaded && <Skeleton className="absolute inset-0 rounded-none" />}
          {origin && (
            <iframe
              key={round}
              ref={frame}
              src={app.url}
              title={app.title}
              // Its own origin, so it keeps its own storage and cannot reach this app's. No top
              // navigation, no camera, microphone or location.
              sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
              allow="clipboard-write"
              referrerPolicy="no-referrer"
              className="absolute inset-0 size-full border-0"
              onLoad={() => { setLoaded(true); if (state.current.allowed) state.current.sendProfile(); }}
            />
          )}
        </div>

        {user && !allowed && asked && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-amber-50 px-3 py-2 dark:bg-amber-400/10" role="region" aria-label={t('Share profile')}>
            <p className="min-w-0 flex-1 text-sm">{t('This mini app asks who you are.')}</p>
            <Button size="sm" variant="ghost" className="rounded-full" onClick={() => setAsked(false)}>{t('Not now')}</Button>
            <Button size="sm" className="rounded-full" onClick={share}>{t('Share profile')}</Button>
          </div>
        )}
      </DialogContent>

      <AlertDialog open={!!signing} onOpenChange={(open) => !open && !busy && decline()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{signing?.kind === 'sign-publish' ? t('Sign and post?') : t('Sign this?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody className="space-y-3">
            <AlertDialogDescription>
              {tf('{host} asks you to sign an event of kind {kind}.', { host, kind: signing?.template.kind ?? 0 })}
              {signing && replacesData(signing.template.kind) && ` ${t('It can replace something you saved before.')}`}
            </AlertDialogDescription>
            {signing && (
              <ScrollArea asChild>
                <pre className="max-h-48 rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap wrap-anywhere" dir="auto">
                  {signing.template.content || t('(no text)')}
                  {signing.template.tags.length > 0 && `\n\n${signing.template.tags.slice(0, 30).map((tag) => tag.join(' ')).join('\n')}`}
                </pre>
              </ScrollArea>
            )}
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t('Decline')}</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(event) => { event.preventDefault(); void sign(); }}>
              {busy && <Loader2 className="animate-spin" />} {signing?.kind === 'sign-publish' ? t('Sign and post') : t('Sign')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}
