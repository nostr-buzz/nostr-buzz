import { useNostr } from '@nostrify/react';
import { Check, Copy, KeyRound, Loader2, Plus } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useRemoteSigner } from '@/hooks/useRemoteSigner';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import {
  acceptConnectLink, appHost, bunkerCode, type ConnectLink, ensureInvite, parseConnectLink, permissionLabels,
  removeSignerApp, type SignerApp,
} from '@/lib/remoteSigner';

/**
 * Settings: other Nostr apps logged in with this account through nostr.buzz (NIP-46). They
 * connect with a code shown here, or with their own `nostrconnect://` link pasted or scanned.
 */
export function ConnectedApps() {
  const { user } = useCurrentUser();
  const account = user?.pubkey;
  const state = useRemoteSigner(account);
  const apps = state?.apps ?? [];
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState('');

  // A nostrconnect code scanned elsewhere in the app arrives as ?connect=.
  const [params, setParams] = useSearchParams();
  const incoming = params.get('connect');
  const [handled, setHandled] = useState<string | null>(null);
  if (incoming && incoming !== handled) {
    setHandled(incoming);
    setLink(incoming);
    setOpen(true);
  }
  useEffect(() => {
    if (!incoming) return;
    setParams((next) => {
      next.delete('connect');
      return next;
    }, { replace: true });
    document.getElementById('connected-apps')?.scrollIntoView({ block: 'center' });
  }, [incoming, setParams]);

  // The dialog has done its part once a new app is connected.
  const [count, setCount] = useState(apps.length);
  if (apps.length !== count) {
    setCount(apps.length);
    if (apps.length > count) setOpen(false);
  }

  if (!account) return null;

  return (
    <>
      {apps.length > 0 && (
        <ul>
          {apps.map((app) => <AppRow key={app.client} app={app} onRemove={() => removeSignerApp(account, app.client)} />)}
        </ul>
      )}
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          {apps.length ? t('Works while nostr.buzz is open.') : t('No apps yet')}
        </p>
        <Button
          size="sm"
          className="shrink-0 rounded-full"
          onClick={() => {
            setLink('');
            setOpen(true);
          }}
        >
          <Plus />
          {t('Connect an app')}
        </Button>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('Connect an app')}</DialogTitle>
            <DialogDescription>{t('Log in to another Nostr app with this account.')}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {open && <ConnectPanels account={account} initialLink={link} onDone={() => setOpen(false)} />}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AppIcon({ app }: { app: Pick<SignerApp, 'image'> }) {
  return (
    <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-primary/10 text-primary">
      {app.image
        ? <img src={app.image} alt="" referrerPolicy="no-referrer" className="size-full object-cover" />
        : <KeyRound className="size-5" aria-hidden />}
    </span>
  );
}

function AppRow({ app, onRemove }: { app: SignerApp; onRemove(): void }) {
  const name = app.name ?? t('An app');
  const host = appHost(app);
  return (
    <li className="flex items-center gap-3 border-b px-4 py-3">
      <AppIcon app={app} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{name}</p>
        <p className="truncate text-sm text-muted-foreground">
          {host && <>{host} · </>}
          <RelativeTime seconds={app.usedAt ?? app.connectedAt} interactive={false} />
        </p>
      </div>
      <Button variant="outline" size="sm" className="shrink-0 rounded-full" aria-label={tf('Disconnect {name}', { name })} onClick={onRemove}>
        {t('Disconnect')}
      </Button>
    </li>
  );
}

function ConnectPanels({ account, initialLink, onDone }: { account: string; initialLink: string; onDone(): void }) {
  return (
    <Tabs defaultValue={initialLink ? 'link' : 'code'} className="gap-4">
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="code">{t('Show code')}</TabsTrigger>
        <TabsTrigger value="link">{t('Paste link')}</TabsTrigger>
      </TabsList>
      <TabsContent value="code">
        <CodePanel account={account} />
      </TabsContent>
      <TabsContent value="link">
        <LinkPanel account={account} initialLink={initialLink} onDone={onDone} />
      </TabsContent>
    </Tabs>
  );
}

function CodePanel({ account }: { account: string }) {
  const { toast } = useToast();
  const code = bunkerCode(useRemoteSigner(account));
  const [copied, setCopied] = useState(false);

  // A code works once: once an app has used it, here is the next one.
  useEffect(() => {
    if (!code) ensureInvite(account);
  }, [code, account]);

  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: t("Couldn't copy"), variant: 'destructive' });
    }
  };

  return (
    <div className="space-y-4 text-center">
      <div className="mx-auto w-fit rounded-2xl border bg-white p-3">
        {code ? <QRCodeCanvas value={code} size={208} /> : <div className="size-52" />}
      </div>
      <p className="text-sm text-muted-foreground">{t('In the app, log in with a bunker code. Scan or paste this.')}</p>
      <Button variant="outline" className="w-full rounded-full" disabled={!code} onClick={() => void copy()}>
        {copied ? <Check /> : <Copy />}
        {copied ? t('Copied') : t('Copy code')}
      </Button>
      <p className="text-xs text-muted-foreground">{t('Works once. Keep it private.')}</p>
    </div>
  );
}

function LinkPanel({ account, initialLink, onDone }: { account: string; initialLink: string; onDone(): void }) {
  const { nostr } = useNostr();
  const { toast } = useToast();
  const [text, setText] = useState(initialLink);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  let link: ConnectLink | undefined;
  let problem: string | undefined;
  if (text.trim()) {
    try {
      link = parseConnectLink(text);
    } catch (reason) {
      problem = reason instanceof Error ? reason.message : t('This is not a nostrconnect link.');
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!link || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await acceptConnectLink(account, link, nostr);
      toast({ title: tf('{name} is connected', { name: link.name ?? t('The app') }) });
      onDone();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      <div className="space-y-2">
        <Input
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setFailed(false);
          }}
          placeholder="nostrconnect://…"
          aria-label={t('Link from the app')}
          aria-invalid={!!problem}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          dir="ltr"
        />
        {problem && <p className="text-sm text-destructive">{problem}</p>}
      </div>

      {link && (
        <div className="space-y-3 rounded-xl border bg-muted/40 p-3">
          <div className="flex items-center gap-3">
            <AppIcon app={link} />
            <div className="min-w-0">
              <p className="truncate font-medium">{link.name ?? t('An app')}</p>
              {appHost(link) && <p className="truncate text-sm text-muted-foreground">{appHost(link)}</p>}
            </div>
          </div>
          {link.permissions.length > 0 && (
            <ul className="space-y-1.5 text-sm text-muted-foreground">
              {permissionLabels(link.permissions).map((permission) => (
                <li key={permission} className="flex items-center gap-2">
                  <Check className="size-4 shrink-0 text-primary" aria-hidden />
                  {permission}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {failed && <p role="alert" className="text-sm text-destructive">{t("Couldn't reach the app. Try again.")}</p>}

      <Button type="submit" className="w-full rounded-full" disabled={!link || busy}>
        {busy && <Loader2 className="animate-spin motion-reduce:animate-none" />}
        {t('Connect')}
      </Button>
    </form>
  );
}
