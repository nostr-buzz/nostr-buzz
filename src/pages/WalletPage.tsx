import { TransactionSkeleton as HistoryLoading } from '@/components/loading/ContentSkeletons';
import { keepPreviousData, skipToken, useQuery } from '@tanstack/react-query';
import { useSeoMeta } from '@unhead/react';
import { ArrowDownLeft, ArrowUpRight, ChevronRight, CloudDownload, Eye, EyeOff, KeyRound, Link2, Loader2, LogOut, Nut, RefreshCw, Search, Settings, Wallet, Zap } from 'lucide-react';
import { type ComponentProps, type ComponentType, useEffect, useId, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router-dom';

import { RelativeTime } from '@/components/RelativeTime';
import { LoginArea } from '@/components/auth/LoginArea';
import { ZapDialog } from '@/components/social/ZapDialog';
import { SectionHeader } from '@/components/SectionHeader';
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
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { WalletActivity } from '@/components/wallet/WalletActivity';
import { BitcoinRate } from '@/components/wallet/BitcoinRate';
import { CashuSection } from '@/components/wallet/CashuWallet';
import { OfflineReceivingDialog } from '@/components/wallet/OfflineReceivingDialog';
import { SparkConnectionsDialog } from '@/components/wallet/SparkConnectionsDialog';
import { CreateSparkDialog, LightningAddressDialog, RecoveryPhraseDialog, RestoreSparkDialog } from '@/components/wallet/SparkDialogs';
import { ConnectNwcDialog, ReceiveDialog, SendDialog, TransactionDetails } from '@/components/wallet/WalletDialogs';
import { useBitcoinPrice } from '@/hooks/useBitcoinPrice';
import { dayKey } from '@/lib/format';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { SUPPORT_ADDRESS, SUPPORT_RECIPIENT } from '@/lib/social/supporters';
import { useWallet } from '@/hooks/useWallet';
import { useWalletZapMessages } from '@/hooks/useWalletZapMessages';
import type { WalletScan } from '@/lib/qr';
import type { PaymentRequest } from '@/lib/wallet/paymentRequest';
import { nip05ServiceAvailable } from '@/lib/nip05';
import { outgoingNote, paymentNotesVersion, subscribePaymentNotes } from '@/lib/wallet/paymentNotes';
import { readStoredWallet } from '@/lib/wallet/storage';
import type { WalletBackend, WalletTx } from '@/lib/wallet/types';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
import { approxFiat, satsToFiat } from '@/lib/wallet/usd';
type WalletIntent = WalletScan | { type: 'support-zap' };
type WalletTab = 'lightning' | 'ecash';

// The sliding pill copies these classes from the active tab, so its size and colour live here too.
const walletTab = 'h-full rounded-full text-base font-semibold data-[state=active]:bg-background data-[state=active]:shadow-sm dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-input data-[state=active]:[&_svg]:text-amber-600 dark:data-[state=active]:[&_svg]:text-primary';

/** The Wallet app: connect a Lightning wallet, see the balance, send, receive and see history. */
export default function WalletPage() {
  const { user } = useCurrentUser();
  const { configured, incomingScan, setIncomingScan } = useWallet();
  const [params, setParams] = useSearchParams();
  const supportLink = params.get('zap') === SUPPORT_ADDRESS;
  const [scan, setScan] = useState<WalletIntent | undefined>(() => incomingScan ?? (supportLink ? { type: 'support-zap' } : undefined));
  const [reviewWallet, setReviewWallet] = useState<WalletBackend>();
  useEffect(() => {
    // The open page owns the request, including during wallet setup. Back, reload
    // and account switches must never reopen a payment or retain a pairing secret.
    if (incomingScan) setIncomingScan(undefined);
  }, [incomingScan, setIncomingScan]);
  useEffect(() => {
    // Carry the public destination through sign-in, then consume it once for this account.
    if (user && supportLink) setParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete('zap');
      return next;
    }, { replace: true });
  }, [user, supportLink, setParams]);
  const clearScan = () => setScan(undefined);
  // Lightning and ecash are two tabs; the last one used opens again. A scanned payment is Lightning.
  const [tab, setTab] = useLocalStorage<WalletTab>('nostr-buzz:wallet-tab', 'lightning');
  const shown: WalletTab = scan ? 'lightning' : tab === 'ecash' ? 'ecash' : 'lightning';
  const choose = (value: string) => {
    if (value === 'ecash' && scan) clearScan();
    setTab(value === 'ecash' ? 'ecash' : 'lightning');
  };
  useSeoMeta({ title: t('Wallet · nostr.buzz') });

  return (
    <div className="wallet-page min-h-dvh bg-muted/30">
      <SectionHeader section="wallet" />
      <main className="mx-auto max-w-2xl px-4 pt-6 pb-8 md:pb-[calc(env(safe-area-inset-bottom)+3rem)]">
        {!user ? (
          <WalletIntro join />
        ) : (
          <Tabs value={shown} onValueChange={choose} className="gap-5">
            <TabsList aria-label={t('Wallet type')}
              className="flex h-12 w-full rounded-full border border-border bg-muted p-1 group-data-[orientation=horizontal]/tabs:h-12 dark:bg-card">
              <TabsTrigger value="lightning" className={walletTab}><Zap aria-hidden="true" />{t('Lightning')}</TabsTrigger>
              <TabsTrigger value="ecash" className={walletTab}><Nut aria-hidden="true" />{t('Ecash')}</TabsTrigger>
            </TabsList>
            <TabsContent value="lightning">
              {configured ? (
                <WalletHome scanned={scan?.type === 'payment' ? scan.request : undefined} supportZap={scan?.type === 'support-zap'} clearScan={clearScan}
                  reviewWallet={reviewWallet} finishReview={() => setReviewWallet(undefined)} />
              ) : (
                <WalletSetup scan={scan} clearScan={clearScan} onReviewReceiving={setReviewWallet} />
              )}
            </TabsContent>
            <TabsContent value="ecash">
              <CashuSection />
            </TabsContent>
          </Tabs>
        )}
      </main>
    </div>
  );
}

function WalletIntro({ join = false }: { join?: boolean }) {
  const price = useBitcoinPrice();
  return (
    <section className={cn('rounded-3xl bg-primary p-6 text-primary-foreground shadow-sm', join && 'py-10 text-center')}>
      {join ? <Wallet aria-hidden="true" className="mx-auto size-10" /> : <Zap aria-hidden="true" className="size-10 fill-current" />}
      <h2 className="mt-3 font-display text-2xl font-extrabold">{t('Your Bitcoin wallet')}</h2>
      <p className="mt-1">{join ? t('Join to send, receive and zap with your wallet.') : t('Send, receive and zap with Lightning, right inside nostr.buzz.')}</p>
      {join && <LoginArea className="mt-6 max-w-40 [&>button]:bg-primary-foreground [&>button]:text-primary [&>button:hover]:bg-primary-foreground/90" />}
      <BitcoinRate price={price} />
    </section>
  );
}

function SetupCard({
  icon: Icon,
  title,
  text,
  onClick,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  text: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-4 rounded-2xl border bg-card p-4 text-start shadow-sm transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-amber-400/15 text-amber-600 dark:text-amber-400">
        <Icon className="size-6" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-muted-foreground">{text}</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
    </button>
  );
}

function WalletSetup({ scan, clearScan, onReviewReceiving }: { scan?: WalletIntent; clearScan: () => void; onReviewReceiving: (wallet: WalletBackend) => void }) {
  const [dialog, setDialog] = useState<'create' | 'restore' | 'connect' | null>(null);
  const toggle = (name: 'create' | 'restore' | 'connect') => (open: boolean) => setDialog(open ? name : null);
  return (
    <div className="space-y-4">
      <WalletIntro />
      {(scan?.type === 'payment' || scan?.type === 'support-zap') && (
        <div className="flex items-center gap-3 rounded-2xl border bg-card p-4">
          <p role="status" className="flex-1 text-sm">{scan.type === 'support-zap' ? t('Set up your wallet to send a zap.') : t('Set up a wallet to continue with your scanned payment.')}</p>
          <Button variant="ghost" size="sm" onClick={clearScan}>{t('Cancel')}</Button>
        </div>
      )}

      <div className="grid auto-rows-fr gap-4">
        <SetupCard icon={Zap} title={t('Create a wallet')} text={t('A built-in Spark wallet with optional offline receiving.')} onClick={() => setDialog('create')} />
        <SetupCard
          icon={KeyRound}
          title={t('Restore with a recovery phrase')}
          text={t('Open your existing Spark wallet on this device.')}
          onClick={() => setDialog('restore')}
        />
        <SetupCard
          icon={Link2}
          title={t('Connect a wallet')}
          text={t('Alby Hub, Primal, Coinos or any wallet with Nostr Wallet Connect.')}
          onClick={() => setDialog('connect')}
        />
      </div>

      {(dialog === 'connect' || scan?.type === 'connect') && <ConnectNwcDialog
        scanned={scan?.type === 'connect' ? scan : undefined}
        onOpenChange={open => {
          toggle('connect')(open);
          if (!open && scan?.type === 'connect') clearScan();
        }}
      />}
      {dialog === 'create' && <CreateSparkDialog open onOpenChange={toggle('create')} onReviewReceiving={onReviewReceiving} />}
      <RestoreSparkDialog open={dialog === 'restore'} onOpenChange={toggle('restore')} />
    </div>
  );
}

/** The address that pays this wallet: registered with the built-in wallet, or given by the NWC string. */
function useWalletAddress(backend: WalletBackend | null) {
  const { user } = useCurrentUser();
  return useQuery({
    queryKey: ['wallet', 'address', user?.pubkey, backend?.kind ?? 'opening'],
    queryFn: backend ? async () => (backend.addresses ? ((await backend.addresses.get()) ?? null) : (backend.lightningAddress ?? null)) : skipToken,
    staleTime: 60_000,
    // One slow answer must not leave the row on "Could not load" until the page is reloaded.
    retry: 3,
    retryDelay: attempt => 1000 * 2 ** attempt,
  });
}

/** An address of another account that still pays this wallet: asked only when this account has none. */
function useLinkedElsewhere(backend: WalletBackend | null, enabled: boolean) {
  const { user } = useCurrentUser();
  const read = backend?.addresses?.linkedElsewhere;
  return useQuery({
    queryKey: ['wallet', 'address-elsewhere', user?.pubkey, backend?.kind ?? 'opening'],
    queryFn: read ? async () => (await read())[0] ?? null : skipToken,
    enabled: enabled && !!read,
    staleTime: 5 * 60_000,
    retry: 1,
  });
}

function Row({
  icon: Icon,
  title,
  value,
  ...buttonProps
}: ComponentProps<'button'> & { icon: ComponentType<{ className?: string }>; title: string; value: string }) {
  return (
    <button
      type="button"
      {...buttonProps}
      className="flex w-full items-center gap-3 px-4 py-3 text-start enabled:hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none disabled:opacity-60 motion-safe:transition-colors"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-foreground/80">
        <Icon className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{title}</span>
        <span className="block truncate text-sm text-muted-foreground" dir="auto">
          {value}
        </span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
    </button>
  );
}

function WalletHome({ scanned, supportZap, clearScan, reviewWallet, finishReview }: {
  scanned?: PaymentRequest; supportZap: boolean; clearScan: () => void; reviewWallet?: WalletBackend; finishReview: () => void;
}) {
  const wallet = useWallet();
  const { connect, backend, status, error, configured } = wallet;
  const [dialog, setDialog] = useState<'send' | 'receive' | 'disconnect' | 'address' | 'phrase' | 'offline' | 'settings' | null>(null);
  const newlyCreated = !!backend && backend === reviewWallet;
  const showOfflineReceiving = newlyCreated || dialog === 'offline';

  // Open the saved wallet when the page is shown.
  useEffect(() => {
    void connect().catch(() => undefined);
  }, [connect]);

  if (status === 'error') {
    return (
      <div className="rounded-2xl border bg-card p-6 text-center">
        <p className="font-semibold">{t('The wallet couldn\'t be opened')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{error}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button variant="outline" className="rounded-full" onClick={() => void connect().catch(() => undefined)}>
            <RefreshCw /> {t('Try again')}
          </Button>
          {configured === 'spark' && (
            <Button variant="outline" className="rounded-full" onClick={() => setDialog('phrase')}>
              <KeyRound /> {t('Recovery phrase')}
            </Button>
          )}
          <Button variant="ghost" className="rounded-full text-destructive hover:text-destructive" onClick={() => setDialog('disconnect')}>
            <LogOut /> {t('Disconnect')}
          </Button>
        </div>
        <DisconnectDialog open={dialog === 'disconnect'} onOpenChange={(open) => setDialog(open ? 'disconnect' : null)} />
        {configured === 'spark' && <RecoveryPhraseDialog open={dialog === 'phrase'} onOpenChange={(open) => setDialog(open ? 'phrase' : null)} />}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <BalanceCard backend={backend} />
      <div className="grid grid-cols-2 gap-3">
        <Button disabled={!backend} className="h-12 rounded-full text-base font-bold" onClick={() => setDialog('receive')}>
          <ArrowDownLeft /> {t('Receive')}
        </Button>
        <Button disabled={!backend} variant="outline" className="h-12 rounded-full text-base font-bold" onClick={() => setDialog('send')}>
          <ArrowUpRight /> {t('Send')}
        </Button>
      </div>
      {backend && <WalletActivity backend={backend} part="pending" />}
      <section aria-label={t('History')}>
        <div className="flex items-center justify-between gap-2 ps-1 pb-1">
          <h2 className="font-display text-sm font-bold tracking-wide text-muted-foreground uppercase">{t('History')}</h2>
          {/* Everything that is not money (address, backup, limits, removing the wallet) is behind this. */}
          <Button variant="ghost" size="sm" className="h-11 rounded-full text-muted-foreground" onClick={() => setDialog('settings')}>
            <Settings /> {t('Wallet settings')}
          </Button>
        </div>
        <div className="overflow-hidden rounded-2xl border bg-card">
          {backend ? <History backend={backend} /> : <HistoryLoading />}
        </div>
      </section>

      <Dialog open={dialog === 'settings'} onOpenChange={(open) => setDialog(open ? 'settings' : null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('Wallet settings')}</DialogTitle>
            <DialogDescription className="sr-only">{backend?.label ?? t('Wallet')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {configured === 'spark' && <SparkRows backend={backend} onOpen={setDialog} />}
            {backend && <WalletActivity backend={backend} part="settings" />}
            <Button disabled={!backend} variant="ghost" className="h-11 w-full rounded-full text-destructive hover:text-destructive" onClick={() => setDialog('disconnect')}>
              <LogOut /> {t('Disconnect wallet')}
            </Button>
          </DialogBody>
        </DialogContent>
      </Dialog>

      {backend && (
        <SendDialog
          open={!showOfflineReceiving && (dialog === 'send' || !!scanned)}
          scanned={scanned}
          backend={backend}
          onOpenChange={open => {
            setDialog(open ? 'send' : null);
            if (!open) clearScan();
          }}
        />
      )}
      {backend && !showOfflineReceiving && supportZap && <ZapDialog pubkey={SUPPORT_RECIPIENT} publicLightningAddress={SUPPORT_ADDRESS} open onOpenChange={open => { if (!open) clearScan(); }} />}
      {backend && <ReceiveDialog open={dialog === 'receive'} onOpenChange={(open) => setDialog(open ? 'receive' : null)} backend={backend} />}
      <DisconnectDialog open={dialog === 'disconnect'} onOpenChange={(open) => setDialog(open ? 'disconnect' : null)} />
      {backend?.addresses && dialog === 'address' && (
        <LightningAddressDialog addresses={backend.addresses} open onOpenChange={(open) => setDialog(open ? 'address' : null)} />
      )}
      {backend?.kind === 'spark' && <RecoveryPhraseDialog open={dialog === 'phrase'} onOpenChange={(open) => setDialog(open ? 'phrase' : null)} />}
      {backend?.kind === 'spark' && showOfflineReceiving && (
        <OfflineReceivingDialog backend={backend} newlyCreated={newlyCreated} onClose={() => { finishReview(); setDialog(null); }} />
      )}
    </div>
  );
}

/** Settings for the built-in wallet. */
function SparkRows({ backend, onOpen }: { backend: WalletBackend | null; onOpen: (dialog: 'address' | 'phrase' | 'offline') => void }) {
  const address = useWalletAddress(backend);
  const elsewhere = useLinkedElsewhere(backend, address.data === null);
  const connections = <Row disabled={!backend} icon={Link2} title={t('Connected apps')} value={t('Manage app access')} />;
  return (
    <div className="divide-y overflow-hidden rounded-2xl border bg-card">
      {(backend ? backend.addresses : nip05ServiceAvailable()) && (
        <Row
          icon={Zap}
          title={t('Lightning address')}
          disabled={!backend}
          value={address.isPending ? '…' : (address.data ?? elsewhere.data ?? (address.isError ? t('Could not load') : t('Get one for zaps')))}
          onClick={() => onOpen('address')}
        />
      )}
      <Row disabled={!backend} icon={CloudDownload} title={t('Offline receiving')} value={t('Manage receiving while your device is offline')} onClick={() => onOpen('offline')} />
      {backend ? <SparkConnectionsDialog>{connections}</SparkConnectionsDialog> : connections}
      <Row disabled={!backend} icon={KeyRound} title={t('Recovery phrase')} value={t('Back up your wallet')} onClick={() => onOpen('phrase')} />
    </div>
  );
}

function BalanceCard({ backend }: { backend: WalletBackend | null }) {
  const [hidden, setHidden] = useLocalStorage('nostr-buzz:wallet-hidden', false);
  const price = useBitcoinPrice();
  const address = useWalletAddress(backend);
  const elsewhere = useLinkedElsewhere(backend, address.data === null);
  const shownAddress = address.data ?? elsewhere.data;
  const balance = useQuery({
    queryKey: ['wallet', 'balance', backend?.kind],
    queryFn: backend ? () => backend.getBalance() : skipToken,
    refetchInterval: 30_000,
    retry: false,
  });
  const dollars = hidden ? undefined : satsToFiat(balance.data, price.data);
  return (
    <div className="relative isolate overflow-hidden rounded-3xl border bg-card p-6 text-card-foreground shadow-sm dark:bg-stone-900 dark:text-white">
      <div className="flex items-center gap-2 text-sm text-muted-foreground dark:text-white/70">
        <Wallet className="size-4" />
        <span className="min-w-0 flex-1 truncate">{backend?.label ?? t('Wallet balance')}</span>
        <button
          type="button"
          onClick={() => setHidden(!hidden)}
          aria-label={hidden ? t('Show balance') : t('Hide balance')}
          className="relative rounded-full p-1.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/10 pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
        >
          {hidden ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      <div className="mt-4 flex min-h-12 items-center gap-2 font-display font-extrabold tracking-tight tabular-nums">
        {hidden ? <span className="text-5xl" aria-label={t('Balance hidden')}>•••••</span>
          : balance.isPending ? <Skeleton aria-hidden="true" className="h-9 w-28 motion-reduce:animate-none" />
          : <span className="text-5xl">{balance.data?.toLocaleString() ?? '-'}</span>}
        <span className="self-end pb-0.5 text-xl text-amber-700 dark:text-amber-400">{t('sats')}</span>
      </div>
      {!hidden && (
        <div className="mt-1 min-h-5 text-sm text-muted-foreground tabular-nums dark:text-white/70">
          {dollars !== undefined && price.data && <span aria-label={t('Estimated value')}>
            {approxFiat(dollars, price.data.currency)}
          </span>}
        </div>
      )}
      <div className="mt-3 min-h-5 text-sm text-muted-foreground dark:text-white/70" role="status">
        {balance.isError ? (
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span>{balance.data === undefined ? t('Balance unavailable.') : t('Showing last known balance.')}</span>
            <button type="button" disabled={balance.isFetching} onClick={() => void balance.refetch()} className="rounded font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-ring">{t('Retry')}</button>
          </div>
        ) : !backend ? t('Opening wallet…') : balance.isPending ? t('Loading balance…')
          : shownAddress ? <p dir="ltr" className="overflow-hidden text-ellipsis whitespace-nowrap">⚡ {shownAddress}</p> : null}
      </div>
      <BitcoinRate price={price} />
      <Zap className="pointer-events-none absolute -end-6 -bottom-8 -z-10 size-40 rotate-12 fill-amber-400/10 text-transparent" aria-hidden="true" />
    </div>
  );
}

/** Payments asked for at first, added by each "Show older", and the most ever asked for. */
const HISTORY_PAGE = 30;
const HISTORY_MORE = 60;
const HISTORY_MAX = 510;

function History({ backend }: { backend: WalletBackend }) {
  'use no memo'; // Reads the saved payment notes while rendering: memoized, it would keep the first answer.
  const { user } = useCurrentUser();
  const scope = [backend.kind, user?.pubkey, user && readStoredWallet(user.pubkey)?.instance];
  // How many payments are asked for: "Show older" raises it.
  const [limit, setLimit] = useState(HISTORY_PAGE);
  const [search, setSearch] = useState('');
  const txs = useQuery({
    queryKey: ['wallet', 'txs', ...scope, limit],
    queryFn: () => backend.listTransactions(limit),
    refetchInterval: 30_000,
    retry: false,
    // The list stays while older payments load.
    placeholderData: keepPreviousData,
  });
  const zaps = useWalletZapMessages(user?.pubkey, txs.data);
  useSyncExternalStore(subscribePaymentNotes, paymentNotesVersion);
  const rows = txs.data?.filter(tx => tx.status === 'completed' && !tx.message && !outgoingNote(backend, tx)) ?? [];
  const readMessages = backend.historyMessages;
  const shared = useQuery({
    queryKey: ['wallet', 'shared-messages', ...scope, rows.map(tx => [tx.direction, tx.id, tx.paymentHash, tx.sparkInvoice])],
    enabled: !!readMessages && rows.length > 0,
    queryFn: async ({ signal }) => Object.fromEntries(await readMessages!(rows, signal)),
    // A new credit can appear before the address server confirms its invoice.
    refetchInterval: 30_000,
    retry: false,
  });
  if (txs.isPending) return <HistoryLoading />;
  if (txs.isError && !txs.data?.length) {
    return (
      <div className="space-y-2 p-4 text-center text-sm">
        <p role="status" className="text-muted-foreground">{t('Transaction history is unavailable.')}</p>
        <Button variant="outline" size="sm" className="rounded-full" disabled={txs.isFetching} onClick={() => void txs.refetch()}>{t('Try again')}</Button>
      </div>
    );
  }
  if (!txs.data?.length) return <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t('No payments yet.')}</p>;
  const noteOf = (tx: WalletTx) => outgoingNote(backend, tx) || tx.message || shared.data?.[tx.id] || zaps.data?.[tx.id]?.message;
  // Search looks at what a row shows: its title, its message and its amount.
  const needle = search.trim().toLowerCase();
  const found = needle
    ? txs.data.filter(tx => [tx.description, noteOf(tx), String(tx.amountSats), tx.amountSats.toLocaleString(), tx.direction === 'incoming' ? t('Received') : t('Sent')]
      .some(part => part?.toLowerCase().includes(needle)))
    : txs.data;
  const mayHaveOlder = txs.data.length >= limit && limit < HISTORY_MAX;
  // Payments under the day they happened, newest day first, with what the day came to.
  const days: { key: number; txs: typeof txs.data }[] = [];
  for (const tx of [...found].sort((x, y) => y.createdAt - x.createdAt)) {
    const key = dayKey(tx.createdAt);
    const day = days.at(-1);
    if (day?.key === key) day.txs.push(tx);
    else days.push({ key, txs: [tx] });
  }
  return (
    <>
      {(txs.data.length > 5 || needle) && (
        <div className="relative border-b">
          <Search aria-hidden="true" className="pointer-events-none absolute start-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} dir="auto" maxLength={80}
            aria-label={t('Search payments')} placeholder={t('Search payments')}
            className="h-11 w-full bg-transparent ps-11 pe-4 text-base outline-none placeholder:text-muted-foreground focus-visible:bg-accent/40 sm:text-sm" />
        </div>
      )}
      {needle && !found.length && <p role="status" className="px-4 py-8 text-center text-sm text-muted-foreground">{t('No payments match.')}</p>}
      {days.map(day => {
        const net = day.txs.reduce((sum, tx) => tx.status !== 'completed' ? sum : sum + (tx.direction === 'incoming' ? tx.amountSats : -tx.amountSats), 0);
        return (
          <section key={day.key} className="border-b last:border-b-0">
            <h3 className="flex items-center justify-between gap-3 bg-muted/50 px-4 py-2 text-xs font-semibold text-muted-foreground">
              <RelativeTime seconds={day.key / 1000} dateOnly interactive={false} className="[&>time]:inline-block [&>time]:first-letter:uppercase" />
              {net !== 0 && <span dir="ltr" className="tabular-nums">{net > 0 ? '+' : '−'}{Math.abs(net).toLocaleString()}</span>}
            </h3>
            <ul className="divide-y">
      {day.txs.map((tx) => {
        const incoming = tx.direction === 'incoming';
        const message = noteOf(tx);
        const title = tx.description && tx.description !== message ? tx.description : (incoming ? t('Received') : t('Sent'));
        return (
          <li key={tx.direction + ':' + tx.id}>
            <TransactionDetails tx={tx} walletKind={backend.kind} message={message} source={zaps.data?.[tx.id]?.source}>
              <button type="button" className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-3 text-start hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                <span
                  className={cn(
                    'flex size-10 shrink-0 items-center justify-center rounded-full',
                    incoming ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {incoming ? <ArrowDownLeft className="size-5" /> : <ArrowUpRight className="size-5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="block font-medium wrap-anywhere">
                    {title}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    <RelativeTime seconds={tx.createdAt} interactive={false} />
                    {tx.status !== 'completed' && ` · ${tx.status === 'pending' ? t('Pending') : t('Failed')}`}
                  </span>
                </span>
                <span
                  className={cn(
                    'shrink-0 font-semibold tabular-nums',
                    incoming && 'text-emerald-600 dark:text-emerald-400',
                    tx.status === 'failed' && 'line-through opacity-60',
                  )}
                >
                  {incoming ? '+' : '−'}
                  {tx.amountSats.toLocaleString()}
                </span>
                {message && <span dir="auto" className="col-span-2 col-start-2 mt-1 min-w-0 text-start text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">{message}</span>}
              </button>
            </TransactionDetails>
          </li>
        );
      })}
            </ul>
          </section>
        );
      })}
      {mayHaveOlder && (
        <div className="p-2">
          <Button variant="ghost" className="h-11 w-full rounded-full text-muted-foreground" disabled={txs.isFetching && txs.isPlaceholderData}
            onClick={() => setLimit(Math.min(HISTORY_MAX, limit + HISTORY_MORE))}>
            {txs.isFetching && txs.isPlaceholderData && <Loader2 className="animate-spin motion-reduce:animate-none" />} {t('Show older')}
          </Button>
        </div>
      )}
    </>
  );
}


function DisconnectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { disconnect, configured } = useWallet();
  const switchId = useId();
  const [hasPhrase, setHasPhrase] = useState(false);
  const builtIn = configured === 'spark';
  const toggle = (value: boolean) => {
    onOpenChange(value);
    if (!value) setHasPhrase(false);
  };
  return (
    <AlertDialog open={open} onOpenChange={toggle}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{builtIn ? t('Remove the wallet?') : t('Disconnect the wallet?')}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>
          <AlertDialogDescription>
            {builtIn
              ? t('It is removed from this device. Without your recovery phrase, any sats in it are lost for good.')
              : t('The connection is removed from this device. Your funds stay in your wallet.')}
          </AlertDialogDescription>
          {builtIn && (
            <div className="flex items-start gap-3 rounded-xl border p-3">
              <Switch id={switchId} checked={hasPhrase} onCheckedChange={setHasPhrase} className="mt-0.5" />
              <Label htmlFor={switchId} className="text-sm leading-snug font-normal">
                {t('I have my recovery phrase written down.')}
              </Label>
            </div>
          )}
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={builtIn && !hasPhrase}
            variant="destructive"
            onClick={() => void disconnect()}
          >
            {builtIn ? t('Remove') : t('Disconnect')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
