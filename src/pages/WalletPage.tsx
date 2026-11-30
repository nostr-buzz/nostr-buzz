import { useQuery } from '@tanstack/react-query';
import { useSeoMeta } from '@unhead/react';
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Cable, ChevronRight, Eye, EyeOff, KeyRound, Link2, Loader2, LogOut, RefreshCw, Wallet, Zap } from 'lucide-react';
import { type ComponentProps, type ComponentType, useEffect, useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { AlbySubwalletDialog } from '@/components/wallet/AlbySubwalletDialog';
import { SparkConnectionsDialog } from '@/components/wallet/SparkConnectionsDialog';
import { CreateSparkDialog, LightningAddressDialog, RecoveryPhraseDialog, RestoreSparkDialog } from '@/components/wallet/SparkDialogs';
import { ConnectNwcDialog, ReceiveDialog, SendDialog } from '@/components/wallet/WalletDialogs';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useWallet } from '@/hooks/useWallet';
import { timeAgo } from '@/lib/social/notes';
import type { WalletBackend } from '@/lib/wallet/types';
import { cn } from '@/lib/utils';

/** The Wallet app: connect a Lightning wallet, see the balance, send, receive and see history. */
export default function WalletPage() {
  const navigate = useNavigate();
  const { user } = useCurrentUser();
  const wallet = useWallet();
  useSeoMeta({ title: 'Wallet · nostr.buzz' });
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/'));

  return (
    <div className="wallet-page min-h-dvh bg-muted/30">
      <header className="sticky top-0 z-10 border-b bg-card pt-[env(safe-area-inset-top)] dark:bg-background/90 dark:backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-xl items-center gap-2 px-2 sm:px-4">
          <Button variant="ghost" size="icon" className="rounded-full" aria-label="Back" onClick={back}>
            <ArrowLeft className="size-5" />
          </Button>
          <h1 className="font-display text-xl font-bold">Wallet</h1>
          <AppSwitcher current="wallet" className="ml-auto" />
        </div>
      </header>
      <main className="mx-auto max-w-xl px-4 pt-6 pb-[calc(env(safe-area-inset-bottom)+3rem)]">
        {!user ? (
          <div className="rounded-2xl border border-dashed bg-card px-6 py-12 text-center">
            <p className="text-muted-foreground">Join to use a wallet.</p>
            <LoginArea className="mt-4 max-w-40" />
          </div>
        ) : wallet.configured ? (
          <WalletHome />
        ) : (
          <WalletSetup />
        )}
      </main>
    </div>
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
      className="flex w-full items-center gap-4 rounded-2xl border bg-card p-4 text-left shadow-sm transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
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

function WalletSetup() {
  const [dialog, setDialog] = useState<'create' | 'restore' | 'connect' | null>(null);
  const toggle = (name: 'create' | 'restore' | 'connect') => (open: boolean) => setDialog(open ? name : null);
  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-3xl bg-gradient-to-br from-amber-300 via-amber-400 to-orange-500 p-6 text-stone-950 shadow-sm">
        <Zap className="size-10 fill-stone-950/90" />
        <h2 className="mt-3 font-display text-2xl font-extrabold">Your Bitcoin wallet</h2>
        <p className="mt-1 text-stone-900/80">Send, receive and zap with Lightning, right inside nostr.buzz.</p>
      </div>

      <SetupCard icon={Zap} title="Create a wallet" text="Built in, on Spark. Only you hold the keys." onClick={() => setDialog('create')} />
      <AlbyHubEntry />
      <SetupCard
        icon={Link2}
        title="Connect another wallet"
        text="Use Nostr Wallet Connect with Primal, Coinos or another wallet."
        onClick={() => setDialog('connect')}
      />
      <button
          type="button"
          onClick={() => setDialog('restore')}
          className="mx-auto block rounded-full px-3 py-2 text-sm font-semibold text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          Restore with a recovery phrase
        </button>

      <ConnectNwcDialog open={dialog === 'connect'} onOpenChange={toggle('connect')} />
      <CreateSparkDialog open={dialog === 'create'} onOpenChange={toggle('create')} />
      <RestoreSparkDialog open={dialog === 'restore'} onOpenChange={toggle('restore')} />
    </div>
  );
}

function AlbyHubEntry() {
  const [dialog, setDialog] = useState<'subwallet' | 'manual' | null>(null);
  return (
    <>
      <SetupCard
        icon={Cable}
        title="Alby Hub subwallet"
        text="Create or reopen a separate wallet for Alby Go, or pair your own Hub."
        onClick={() => setDialog('subwallet')}
      />
      {dialog === 'subwallet' && <AlbySubwalletDialog onClose={() => setDialog(null)} onManual={() => setDialog('manual')} />}
      {dialog === 'manual' && <ConnectNwcDialog albyHub open onOpenChange={open => { if (!open) setDialog(null); }} />}
    </>
  );
}

/** The address that pays this wallet: registered with the built-in wallet, or given by the NWC string. */
function useWalletAddress(backend: WalletBackend) {
  return useQuery({
    queryKey: ['wallet', 'address'],
    queryFn: async () => (backend.addresses ? ((await backend.addresses.get()) ?? null) : (backend.lightningAddress ?? null)),
    staleTime: 60_000,
    retry: false,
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
      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none"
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

function WalletHome() {
  const wallet = useWallet();
  const { connect, backend, status, error, configured } = wallet;
  const [dialog, setDialog] = useState<'send' | 'receive' | 'disconnect' | 'address' | 'phrase' | null>(null);

  // Open the saved wallet when the page is shown.
  useEffect(() => {
    void connect().catch(() => undefined);
  }, [connect]);

  if (status === 'error') {
    return (
      <div className="rounded-2xl border bg-card p-6 text-center">
        <p className="font-semibold">The wallet couldn't be opened</p>
        <p className="mt-1 text-sm text-muted-foreground">{error}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button variant="outline" className="rounded-full" onClick={() => void connect().catch(() => undefined)}>
            <RefreshCw /> Try again
          </Button>
          {configured === 'spark' && (
            <Button variant="outline" className="rounded-full" onClick={() => setDialog('phrase')}>
              <KeyRound /> Recovery phrase
            </Button>
          )}
          <Button variant="ghost" className="rounded-full text-destructive hover:text-destructive" onClick={() => setDialog('disconnect')}>
            <LogOut /> Disconnect
          </Button>
        </div>
        <AlbyHubEntry key="alby-hub" />
        <DisconnectDialog open={dialog === 'disconnect'} onOpenChange={(open) => setDialog(open ? 'disconnect' : null)} />
        {configured === 'spark' && <RecoveryPhraseDialog open={dialog === 'phrase'} onOpenChange={(open) => setDialog(open ? 'phrase' : null)} />}
      </div>
    );
  }

  if (!backend) {
    return (
      <div className="space-y-4">
        <div aria-busy="true" className="space-y-4">
          <Skeleton className="h-44 w-full rounded-3xl" />
          <Skeleton className="h-12 w-full rounded-full" />
        </div>
        <AlbyHubEntry key="alby-hub" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <BalanceCard backend={backend} />
      <div className="grid grid-cols-2 gap-3">
        <Button className="h-12 rounded-full text-base font-bold" onClick={() => setDialog('receive')}>
          <ArrowDownLeft /> Receive
        </Button>
        <Button variant="outline" className="h-12 rounded-full text-base font-bold" onClick={() => setDialog('send')}>
          <ArrowUpRight /> Send
        </Button>
      </div>
      {backend.kind === 'spark' && <SparkRows backend={backend} onOpen={setDialog} />}
      <AlbyHubEntry key="alby-hub" />
      <History backend={backend} />
      <Button variant="ghost" className="w-full rounded-full text-muted-foreground" onClick={() => setDialog('disconnect')}>
        <LogOut /> Disconnect wallet
      </Button>

      <SendDialog open={dialog === 'send'} onOpenChange={(open) => setDialog(open ? 'send' : null)} backend={backend} />
      <ReceiveDialog open={dialog === 'receive'} onOpenChange={(open) => setDialog(open ? 'receive' : null)} backend={backend} />
      <DisconnectDialog open={dialog === 'disconnect'} onOpenChange={(open) => setDialog(open ? 'disconnect' : null)} />
      {backend.addresses && (
        <LightningAddressDialog addresses={backend.addresses} open={dialog === 'address'} onOpenChange={(open) => setDialog(open ? 'address' : null)} />
      )}
      {backend.kind === 'spark' && <RecoveryPhraseDialog open={dialog === 'phrase'} onOpenChange={(open) => setDialog(open ? 'phrase' : null)} />}
    </div>
  );
}

/** Settings for the built-in wallet. */
function SparkRows({ backend, onOpen }: { backend: WalletBackend; onOpen: (dialog: 'address' | 'phrase') => void }) {
  const address = useWalletAddress(backend);
  return (
    <div className="divide-y overflow-hidden rounded-2xl border bg-card">
      {backend.addresses && (
        <Row
          icon={Zap}
          title="Lightning address"
          value={address.isLoading ? '…' : (address.data ?? 'Get one for zaps')}
          onClick={() => onOpen('address')}
        />
      )}
      <SparkConnectionsDialog>
        <Row icon={Link2} title="Connected apps" value="Manage Nostr Wallet Connect access" />
      </SparkConnectionsDialog>
      <Row icon={KeyRound} title="Recovery phrase" value="Back up your wallet" onClick={() => onOpen('phrase')} />
    </div>
  );
}

function BalanceCard({ backend }: { backend: WalletBackend }) {
  const [hidden, setHidden] = useLocalStorage('nostr-buzz:wallet-hidden', false);
  const address = useWalletAddress(backend);
  const balance = useQuery({
    queryKey: ['wallet', 'balance', backend.kind],
    queryFn: () => backend.getBalance(),
    refetchInterval: 30_000,
  });
  return (
    <div className="relative isolate overflow-hidden rounded-3xl border bg-card p-6 text-card-foreground shadow-sm dark:bg-linear-to-br dark:from-stone-800 dark:to-stone-900 dark:text-white">
      <div className="flex items-center gap-2 text-sm text-muted-foreground dark:text-white/70">
        <Wallet className="size-4" />
        <span className="min-w-0 flex-1 truncate">{backend.label}</span>
        <button
          type="button"
          onClick={() => setHidden(!hidden)}
          aria-label={hidden ? 'Show balance' : 'Hide balance'}
          className="rounded-full p-1.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/10"
        >
          {hidden ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      <p className="mt-4 font-display text-5xl font-extrabold tracking-tight tabular-nums">
        {balance.isLoading ? <Loader2 className="inline size-10 animate-spin text-muted-foreground" /> : hidden ? '•••••' : (balance.data ?? 0).toLocaleString()}
        <span className="ml-2 text-xl font-bold text-amber-700 dark:text-amber-400">sats</span>
      </p>
      {balance.isError && <p className="mt-2 text-sm text-destructive dark:text-red-300">{balance.error instanceof Error ? balance.error.message : 'Could not load the balance.'}</p>}
      {address.data && (
        <p className="mt-3 truncate text-sm text-muted-foreground dark:text-white/70" dir="ltr">
          ⚡ {address.data}
        </p>
      )}
      <Zap className="pointer-events-none absolute -right-6 -bottom-8 -z-10 size-40 rotate-12 fill-amber-400/10 text-transparent" aria-hidden="true" />
    </div>
  );
}

function History({ backend }: { backend: WalletBackend }) {
  const txs = useQuery({
    queryKey: ['wallet', 'txs', backend.kind],
    queryFn: () => backend.listTransactions(30),
    refetchInterval: 30_000,
    retry: false,
  });
  return (
    <section aria-label="History">
      <h2 className="px-1 pb-2 font-display text-sm font-bold tracking-wide text-muted-foreground uppercase">History</h2>
      <div className="overflow-hidden rounded-2xl border bg-card">
        {txs.isLoading ? (
          <div className="space-y-3 p-4">
            {Array.from({ length: 3 }, (_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        ) : txs.isError ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">This wallet doesn't share its history.</p>
        ) : !txs.data?.length ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">No payments yet.</p>
        ) : (
          <ul className="divide-y">
            {txs.data.map((tx) => {
              const incoming = tx.direction === 'incoming';
              return (
                <li key={tx.id} className="flex items-center gap-3 px-4 py-3">
                  <span
                    className={cn(
                      'flex size-10 shrink-0 items-center justify-center rounded-full',
                      incoming ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {incoming ? <ArrowDownLeft className="size-5" /> : <ArrowUpRight className="size-5" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium" dir="auto">
                      {tx.description || (incoming ? 'Received' : 'Sent')}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {timeAgo(tx.createdAt)}
                      {tx.status !== 'completed' && ` · ${tx.status === 'pending' ? 'Pending' : 'Failed'}`}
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
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

function DisconnectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { disconnect, configured } = useWallet();
  const checkboxId = useId();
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
          <AlertDialogTitle>{builtIn ? 'Remove the wallet?' : 'Disconnect the wallet?'}</AlertDialogTitle>
          <AlertDialogDescription>
            {builtIn
              ? 'It is removed from this device. Without your recovery phrase, any sats in it are lost for good.'
              : 'The connection is removed from this device. Your funds stay in your wallet.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {builtIn && (
          <div className="flex items-start gap-3 rounded-xl border p-3">
            <Checkbox id={checkboxId} checked={hasPhrase} onCheckedChange={(value) => setHasPhrase(value === true)} className="mt-0.5" />
            <Label htmlFor={checkboxId} className="text-sm leading-snug font-normal">
              I have my recovery phrase written down.
            </Label>
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={builtIn && !hasPhrase}
            variant="destructive"
            onClick={() => void disconnect()}
          >
            {builtIn ? 'Remove' : 'Disconnect'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
