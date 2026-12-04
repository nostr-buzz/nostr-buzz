import { Loader2 } from 'lucide-react';
import { type FormEvent, useLayoutEffect, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { WalletPairingLink } from '@/components/wallet/WalletPairingLink';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useWallet } from '@/hooks/useWallet';
import { PUSH_SERVER } from '@/lib/push/client';
import {
  createHostedConnection, listHostedConnections, pendingHostedGrants, revokeHostedConnection,
  type HostedGrant, type HostedSession, type PendingHostedGrant,
} from '@/lib/wallet/hostedConnections';
import { readStoredWallet } from '@/lib/wallet/storage';

import { t, tf } from '@/lib/i18n';
type Loaded = { session: HostedSession; grants: HostedGrant[] };

function message(error: unknown) {
  return error instanceof Error && error.name !== 'ZodError' ? error.message : t('The wallet host returned an unexpected response.');
}

export function HostedConnectionsPanel({ creating, setCreating }: { creating: boolean; setCreating: (value: boolean) => void }) {
  const { user } = useCurrentUser();
  const { backend, recoveryPhrase } = useWallet();
  const [loaded, setLoaded] = useState<Loaded>();
  const [pending, setPending] = useState<PendingHostedGrant[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState('');
  const [automatic, setAutomatic] = useState(false);
  const [allowHistory, setAllowHistory] = useState(false);
  const [allowHolds, setAllowHolds] = useState(false);
  const [consent, setConsent] = useState(false);
  const [pairing, setPairing] = useState<{ grant: HostedGrant; link: string }>();
  const [revoking, setRevoking] = useState('');
  const [feedback, setFeedback] = useState('');
  const field = useId();
  const formId = useId();

  useLayoutEffect(() => {
    const controller = new AbortController();
    const owner = user?.pubkey;
    const stored = owner && readStoredWallet(owner);
    const instance = stored && stored.kind === 'spark' ? stored.instance : undefined;
    let activeSession: HostedSession | undefined;
    function checkCurrent() {
      controller.signal.throwIfAborted();
      const current = owner && readStoredWallet(owner);
      if (!current || current.kind !== 'spark' || !instance || current.instance !== instance) {
        throw new Error(t('The wallet changed. Reopen your Spark wallet.'));
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (activeSession && (event.key === null || event.key.startsWith('nostr-buzz:hosted-pairing:'))) {
        try {
          const saved = pendingHostedGrants(activeSession);
          setPending(saved);
          setPairing(current => saved.some(row => row.client === current?.grant.client && !row.revoking) ? current : undefined);
        } catch (error) {
          setPairing(undefined);
          setFeedback(message(error));
        }
      }
      if (event.key !== null && event.key !== 'nostr-buzz:wallet:' + owner) return;
      if (owner && readStoredWallet(owner)?.instance === instance) return;
      controller.abort();
      setLoaded(undefined);
      setPending([]);
      setPairing(undefined);
      setConsent(false);
      setCreating(false);
      setRevoking('');
      setFeedback(t('The wallet changed. Reopen your Spark wallet.'));
    };
    async function load() {
      if (!PUSH_SERVER) throw new Error(t('Hosted connections are unavailable on this deployment.'));
      if (!user || !backend?.getInfo || backend.kind !== 'spark') throw new Error(t('Open your Spark wallet to manage hosted apps.'));
      checkCurrent();
      const { pubkey: wallet } = await backend.getInfo();
      if (!/^(02|03)[0-9a-f]{64}$/.test(wallet)) throw new Error(t('Could not verify the active Spark wallet.'));
      const session: HostedSession = { wallet, owner: user.pubkey, signer: user.signer, signal: controller.signal, checkCurrent };
      activeSession = session;
      const grants = await listHostedConnections(session);
      checkCurrent();
      setLoaded({ session, grants });
      setPending(pendingHostedGrants(session));
    }
    // A single NIP-98 authorization on opening the hosted tab, including in React Strict Mode.
    const timer = window.setTimeout(() => {
      void load().catch(error => { if (!controller.signal.aborted) setFeedback(message(error)); });
    }, 0);
    window.addEventListener('storage', onStorage);
    return () => {
      clearTimeout(timer);
      controller.abort();
      window.removeEventListener('storage', onStorage);
    };
  }, [user, backend, attempt, setCreating]);

  function refresh() {
    setLoaded(undefined);
    setFeedback('');
    setAttempt(value => value + 1);
  }

  async function create(saved?: PendingHostedGrant) {
    if (!loaded || creating || revoking || (!saved && (!consent || !name.trim()))) return;
    const { session } = loaded;
    setCreating(true);
    setFeedback('');
    try {
      const result = await createHostedConnection(session, saved ?? {
        name, paymentMode: automatic ? 'automatic' : 'blocked', allowHistory, allowHolds,
      }, !!saved || consent, recoveryPhrase, saved?.client);
      session.checkCurrent();
      setPairing(result);
      setPending(pendingHostedGrants(session));
      setLoaded({ session, grants: [...loaded.grants.filter(app => app.client !== result.grant.client), result.grant] });
      setName('');
      setAutomatic(false);
      setAllowHistory(false);
      setAllowHolds(false);
      setConsent(false);
    } catch (error) {
      if (!session.signal.aborted) {
        setConsent(false);
        setFeedback(message(error));
        // The host may have saved the grant before the browser lost its reply.
        try {
          setPending(pendingHostedGrants(session));
          const grants = await listHostedConnections(session);
          session.checkCurrent();
          setLoaded({ session, grants });
        } catch { /* Keep the original error and encrypted pending request for retry. */ }
      }
    } finally {
      if (!session.signal.aborted) setCreating(false);
    }
  }

  async function revoke(app: HostedGrant) {
    if (!loaded || creating || revoking) return;
    const { session } = loaded;
    setRevoking(app.id);
    setFeedback('');
    try {
      await revokeHostedConnection(session, app);
      session.checkCurrent();
      setPending(pendingHostedGrants(session));
      setLoaded({ session, grants: loaded.grants.filter(grant => grant.id !== app.id) });
      setFeedback(tf('Access revoked for {name}.', { name: app.name }));
    } catch (error) {
      if (!session.signal.aborted) {
        setFeedback(message(error) + t(' Retry revocation to confirm access has stopped.'));
        try { setPending(pendingHostedGrants(session)); } catch { /* The server list still offers revoke. */ }
      }
    } finally {
      if (!session.signal.aborted) setRevoking('');
    }
  }

  if (pairing) {
    return (
      <>
        <DialogHeader>
          <DialogTitle className="truncate">{t('Connect')}{' '}<bdi>{pairing.grant.name}</bdi></DialogTitle>
        </DialogHeader>
        <WalletPairingLink link={pairing.link}>
          <DialogDescription>
            {t('Copy this private link into the app’s Nostr Wallet Connect settings, or scan it on another device. Anyone with it has this app’s access. An encrypted copy of the pairing key is saved for your Nostr account in this browser.')}
          </DialogDescription>
          <p className="text-sm">{pairing.grant.paymentMode === 'automatic' ? t('This app can spend your entire Spark balance without approval.') : t('Payments are blocked for this app.')}
            {' '}{pairing.grant.allowHistory ? t('This app can read your history and receive payment notifications.') : t('Wallet history is private.')}
            {pairing.grant.allowHolds && t(' This app can create, look up and settle its own hold invoices.')}</p>
        </WalletPairingLink>
      </>
    );
  }

  const busy = creating || !!revoking;
  const unlisted = loaded ? pending.filter(row => !loaded.grants.some(app => app.client === row.client)) : [];
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('Hosted connections')}</DialogTitle>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <DialogDescription>{t('These apps use your existing Spark balance through nostr.buzz, even when your phone is off.')}</DialogDescription>
        {loaded && (loaded.grants.length ? (
          <ul aria-label={t('Hosted apps')} className="divide-y rounded-xl border">
            {loaded.grants.map(app => {
              const saved = pending.find(row => row.client === app.client);
              return <li key={app.id} className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p dir="auto" className="font-semibold wrap-anywhere">{app.name}</p>
                  <p className="text-sm text-muted-foreground">{app.paymentMode === 'automatic' ? t('Automatic payments allowed') : t('Payments blocked')}
                    {' · '}{app.allowHistory ? t('History shared') : t('History private')}{app.allowHolds ? t(' · Hold invoices enabled') : ''}</p>
                  {app.allowHolds && <p className="text-sm text-muted-foreground">{t('Settle open holds before revoking this app, or payers may have to wait for the Lightning timeout.')}</p>}
                  {saved && !saved.id && <p className="text-sm">{t('Pairing key saved. Retry to confirm the host is ready.')}</p>}
                </div>
                {saved?.escrow && !saved.revoking && <Button variant="outline" disabled={busy} onClick={() => void create(saved)}>
                  {saved.id ? t('Show pairing link') : t('Retry pairing')}
                </Button>}
                <Button variant="outline" disabled={busy} aria-label={tf('Revoke hosted access for {name}', { name: app.name })} onClick={() => void revoke(app)}>
                  {revoking === app.id ? t('Revoking…') : saved?.revoking ? t('Retry revocation') : t('Revoke')}
                </Button>
              </li>;
            })}
          </ul>
        ) : !unlisted.length && <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">{t('No hosted apps yet.')}</p>)}
        {unlisted.map(row => (
          <div key={row.client} className="space-y-2 rounded-xl border p-3 text-sm">
            <p className="font-semibold wrap-anywhere"><bdi>{row.name}</bdi></p>
            <p>{row.paymentMode === 'automatic' ? t('Automatic payments allowed') : t('Payments blocked')} · {row.allowHistory ? t('History shared') : t('History private')}.
              {' '}{row.id ? t('The host no longer lists this app. Confirm revocation to clear its saved pairing.')
                : t('Pairing is pending. Retry with the saved key to confirm the host is ready.')}</p>
            {row.id ? <Button variant="outline" disabled={busy} onClick={() => { if (row.id) void revoke({ ...row, id: row.id }); }}>
              {row.revoking ? t('Retry revocation') : t('Confirm revocation')}
            </Button> : <Button variant="outline" disabled={busy} onClick={() => void create(row)}>{t('Retry pairing')}</Button>}
          </div>
        ))}
        {!loaded && !feedback && <p role="status" className="text-sm text-muted-foreground">{t('Loading hosted apps…')}</p>}
        <p role="status" className="text-sm empty:hidden">{feedback}</p>
        {(loaded || feedback) && <Button variant="outline" disabled={busy} onClick={refresh}>{t('Refresh hosted apps')}</Button>}

        {loaded && (
          <form id={formId} className="space-y-4" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void create(); }}>
            <div className="space-y-2">
              <Label htmlFor={field + '-name'}>{t('Hosted app name')}</Label>
              <Input id={field + '-name'} value={name} onChange={e => setName(e.target.value)}
                disabled={busy} required maxLength={64} autoComplete="off" dir="auto" />
            </div>
            <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-medium">
              {t('Share transaction history')}
              <Switch checked={allowHistory} onCheckedChange={setAllowHistory} disabled={busy} aria-describedby={field + '-history'} />
            </label>
            <p id={field + '-history'} className="text-sm text-muted-foreground">
              {t('Includes shared payment and zap messages, plus incoming and outgoing payment notifications.')}
            </p>
            <div className="space-y-1">
              <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-medium">
                {t('Allow hold invoices')}
                <Switch checked={allowHolds} onCheckedChange={setAllowHolds} disabled={busy} aria-describedby={field + '-holds'} />
              </label>
              <p id={field + '-holds'} className="text-sm text-muted-foreground">
                {t('The app can create a hold invoice and settle it with the payment secret. Spark lacks early cancellation. A payer’s funds can stay locked until settlement or the Lightning timeout.')}
              </p>
            </div>
            <div className="space-y-1">
              <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-medium">
                {t('Allow automatic payments')}
                <Switch checked={automatic} onCheckedChange={setAutomatic} disabled={busy} aria-describedby={field + '-payments'} />
              </label>
              <p id={field + '-payments'} className="text-sm text-muted-foreground">
                {t('If enabled, this app can spend your entire available balance without asking for approval.')}
              </p>
            </div>
            <div className="space-y-3 rounded-xl border bg-muted/40 p-4">
              <h3 className="font-semibold">{t('Server custody')}</h3>
              <p id={field + '-custody'} className="text-sm">
                {t('Creating a hosted connection sends nostr.buzz the encrypted account extended private key (xprv) for this Spark wallet. The server can decrypt it and spend your whole balance, even when payments are blocked for the app. Your recovery phrase stays on this device. Revoking the app stops its access. It cannot invalidate a copy of the wallet keys.')}
              </p>
              <div className="flex items-start gap-2">
                <Checkbox id={field + '-consent'} checked={consent} onCheckedChange={value => setConsent(value === true)}
                  disabled={busy} aria-describedby={field + '-custody'} />
                <Label htmlFor={field + '-consent'} className="leading-snug">{t('I authorize nostr.buzz to hold spending keys for this wallet.')}</Label>
              </div>
            </div>
          </form>
        )}
      </DialogBody>
      {loaded && (
        <DialogFooter>
          <Button type="submit" form={formId} className="h-11 w-full rounded-full" disabled={busy || !consent || !name.trim()}>
            {creating && <Loader2 className="motion-safe:animate-spin" />}
            {creating ? t('Creating hosted connection…') : t('Create hosted connection')}
          </Button>
        </DialogFooter>
      )}
    </>
  );
}
