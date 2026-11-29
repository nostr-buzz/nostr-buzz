import { useQuery } from '@tanstack/react-query';
import { useSeoMeta } from '@unhead/react';
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Eye, EyeOff, Link2, Loader2, LogOut, RefreshCw, Wallet, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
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
import { Skeleton } from '@/components/ui/skeleton';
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
    <div className="min-h-dvh bg-muted/30">
      <header className="sticky top-0 z-10 border-b bg-background/90 pt-[env(safe-area-inset-top)] backdrop-blur-md">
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

function WalletSetup() {
  const [connectOpen, setConnectOpen] = useState(false);
  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-3xl bg-gradient-to-br from-amber-300 via-amber-400 to-orange-500 p-6 text-stone-950 shadow-sm">
        <Zap className="size-10 fill-stone-950/90" />
        <h2 className="mt-3 font-display text-2xl font-extrabold">Your Bitcoin wallet</h2>
        <p className="mt-1 text-stone-900/80">Send, receive and zap with Lightning, right inside nostr.buzz.</p>
      </div>

      <button
        type="button"
        onClick={() => setConnectOpen(true)}
        className="flex w-full items-center gap-4 rounded-2xl border bg-card p-4 text-left shadow-sm transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-amber-400/15 text-amber-600 dark:text-amber-400">
          <Link2 className="size-6" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Connect a wallet</span>
          <span className="block text-sm text-muted-foreground">Alby Hub, Primal, Coinos or any wallet with Nostr Wallet Connect.</span>
        </span>
      </button>

      <ConnectNwcDialog open={connectOpen} onOpenChange={setConnectOpen} />
    </div>
  );
}

function WalletHome() {
  const wallet = useWallet();
  const { connect, backend, status, error } = wallet;
  const [dialog, setDialog] = useState<'send' | 'receive' | 'disconnect' | null>(null);

  // Open the saved wallet when the page is shown.
  useEffect(() => {
    void connect().catch(() => undefined);
  }, [connect]);

  if (status === 'error') {
    return (
      <div className="rounded-2xl border bg-card p-6 text-center">
        <p className="font-semibold">The wallet couldn't be opened</p>
        <p className="mt-1 text-sm text-muted-foreground">{error}</p>
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="outline" className="rounded-full" onClick={() => void connect().catch(() => undefined)}>
            <RefreshCw /> Try again
          </Button>
          <Button variant="ghost" className="rounded-full text-destructive hover:text-destructive" onClick={() => setDialog('disconnect')}>
            <LogOut /> Disconnect
          </Button>
        </div>
        <DisconnectDialog open={dialog === 'disconnect'} onOpenChange={(open) => setDialog(open ? 'disconnect' : null)} />
      </div>
    );
  }

  if (!backend) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-44 w-full rounded-3xl" />
        <Skeleton className="h-12 w-full rounded-full" />
        <Skeleton className="h-16 w-full rounded-2xl" />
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
      <History backend={backend} />
      <Button variant="ghost" className="w-full rounded-full text-muted-foreground" onClick={() => setDialog('disconnect')}>
        <LogOut /> Disconnect wallet
      </Button>

      <SendDialog open={dialog === 'send'} onOpenChange={(open) => setDialog(open ? 'send' : null)} backend={backend} />
      <ReceiveDialog open={dialog === 'receive'} onOpenChange={(open) => setDialog(open ? 'receive' : null)} backend={backend} />
      <DisconnectDialog open={dialog === 'disconnect'} onOpenChange={(open) => setDialog(open ? 'disconnect' : null)} />
    </div>
  );
}

function BalanceCard({ backend }: { backend: WalletBackend }) {
  const [hidden, setHidden] = useLocalStorage('nostr-buzz:wallet-hidden', false);
  const balance = useQuery({
    queryKey: ['wallet', 'balance', backend.kind],
    queryFn: () => backend.getBalance(),
    refetchInterval: 30_000,
  });
  return (
    <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-stone-900 to-stone-800 p-6 text-white shadow-md dark:from-stone-800 dark:to-stone-900">
      <div className="flex items-center gap-2 text-sm text-white/70">
        <Wallet className="size-4" />
        <span className="min-w-0 flex-1 truncate">{backend.label}</span>
        <button
          type="button"
          onClick={() => setHidden(!hidden)}
          aria-label={hidden ? 'Show balance' : 'Hide balance'}
          className="rounded-full p-1.5 hover:bg-white/10"
        >
          {hidden ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      <p className="mt-4 font-display text-5xl font-extrabold tracking-tight tabular-nums">
        {balance.isLoading ? <Loader2 className="inline size-10 animate-spin text-white/60" /> : hidden ? '•••••' : (balance.data ?? 0).toLocaleString()}
        <span className="ml-2 text-xl font-bold text-amber-400">sats</span>
      </p>
      {balance.isError && <p className="mt-2 text-sm text-red-300">{balance.error instanceof Error ? balance.error.message : 'Could not load the balance.'}</p>}
      {backend.lightningAddress && (
        <p className="mt-3 truncate text-sm text-white/70" dir="ltr">
          ⚡ {backend.lightningAddress}
        </p>
      )}
      <Zap className="pointer-events-none absolute -right-6 -bottom-8 size-40 rotate-12 fill-amber-400/10 text-transparent" aria-hidden="true" />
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
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect the wallet?</AlertDialogTitle>
          <AlertDialogDescription>
            {configured === 'spark'
              ? 'It is removed from this device. You need your recovery phrase to get it back.'
              : 'The connection is removed from this device. Your funds stay in your wallet.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => void disconnect()}>
            Disconnect
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
