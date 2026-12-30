import { useNostr } from '@nostrify/react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useSeoMeta } from '@unhead/react';
import { CircleCheck, Link2Off, Loader2, ShieldAlert } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ReactNode, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { Logo } from '@/components/brand/Brand';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { recoveryQuery } from '@/hooks/useRecovery';
import { t } from '@/lib/i18n';
import { ANSWER_RELAYS, askerOf, findPiece, recoveryCode, wrapPiece } from '@/lib/recovery';

/** /recover/<npub>#r=<key>: someone who lost their key asks a recovery friend for help. */
export default function RecoverPage() {
  const { npub } = useParams<{ npub: string }>();
  const { user } = useCurrentUser();
  const asker = askerOf(useLocation().hash);
  const owner = useMemo(() => {
    try {
      const decoded = nip19.decode(npub ?? '');
      return decoded.type === 'npub' ? decoded.data : undefined;
    } catch {
      return undefined;
    }
  }, [npub]);
  useSeoMeta({ title: t('Help a friend'), robots: 'noindex' });

  return (
    <div className="chat-wallpaper flex min-h-dvh flex-col">
      <PageHeader className="mx-auto flex w-full max-w-3xl items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <Link to="/" className="rounded-lg"><Logo markClassName="size-7" /></Link>
      </PageHeader>
      <main className="flex flex-1 items-center justify-center p-4 max-md:pb-28">
        <div className="w-full max-w-sm rounded-3xl border bg-background p-6 text-center">
          {!owner || !asker ? (
            <>
              <Link2Off aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
              <h1 className="mt-3 text-xl font-bold">{t('This link is not complete')}</h1>
              <Button asChild className="mt-6 rounded-full"><Link to="/">{t('Go to nostr.buzz')}</Link></Button>
            </>
          ) : (
            <>
              <UserAvatar pubkey={owner} className="mx-auto size-20" />
              <h1 className="mt-3 text-xl font-bold"><AuthorName pubkey={owner} /></h1>
              <p className="mt-1 text-muted-foreground">{t('Someone wants this account back')}</p>
              <div className="mt-5">
                {!user ? <><p className="mb-3 text-sm text-muted-foreground">{t('Log in to help.')}</p><LoginArea /></>
                  : user.pubkey === owner ? <p className="text-sm text-muted-foreground">{t('This is your account. Send the link to your recovery friends.')}</p>
                    : <Help key={`${user.pubkey}:${asker}`} owner={owner} asker={asker} />}
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p role="status" className="text-sm text-muted-foreground">{children}</p>;
}

function Help({ owner, asker }: { owner: string; asker: string }) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { sendRecoveryNote } = useDM();
  const [checked, setChecked] = useState(false);
  const event = useQuery(recoveryQuery(nostr, owner));
  const piece = useQuery({
    queryKey: ['recovery-piece', user?.pubkey, event.data?.id],
    enabled: !!user && event.data !== undefined,
    gcTime: 0,
    retry: false,
    queryFn: async () => (user && await findPiece(event.data ?? undefined, user.pubkey, user.signer)) ?? null,
  });
  const code = useQuery({ queryKey: ['recovery-code', owner, asker], staleTime: Infinity, queryFn: () => recoveryCode(owner, asker) });

  const help = useMutation({
    mutationFn: async () => {
      if (!user || !piece.data) throw new Error(t('You need to be logged in.'));
      const wrap = await wrapPiece(piece.data, asker, user.pubkey, user.signer);
      // The account hears of it first: whoever still holds the key can stop a thief.
      await sendRecoveryNote(owner, 'helped');
      await nostr.event(wrap, { relays: ANSWER_RELAYS, signal: AbortSignal.timeout(10_000) });
    },
  });

  if (event.isError || piece.isError) {
    return (
      <div className="space-y-3">
        <Note>{t('Could not reach the relays. Try again.')}</Note>
        <Button variant="outline" className="rounded-full" onClick={() => void event.refetch()}>{t('Try again')}</Button>
      </div>
    );
  }
  if (piece.isPending) return <Skeleton className="h-40 w-full rounded-xl" />;
  if (!piece.data) return <Note>{t("You are not one of this account's recovery friends.")}</Note>;
  if (help.isSuccess) {
    return (
      <div role="status" className="space-y-2">
        <CircleCheck aria-hidden="true" className="mx-auto size-10 text-emerald-600 dark:text-emerald-400" />
        <p className="font-semibold">{t('Thank you! Your piece is sent.')}</p>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <p className="flex gap-2 rounded-xl border border-amber-300/70 bg-amber-50 p-3 text-start text-sm text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-100">
        <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {t('Call or meet them first. A message alone can be a trick to steal the account.')}
      </p>
      <div className="rounded-xl bg-muted px-3 py-2">
        <p className="text-xs text-muted-foreground">{t('They must read you this code')}</p>
        <p dir="ltr" className="min-h-8 font-mono text-2xl font-semibold tracking-wider">{code.data}</p>
      </div>
      <label className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-start">
        <Switch checked={checked} onCheckedChange={setChecked} />
        <span className="text-sm font-medium">{t('I talked to them, and the code matches')}</span>
      </label>
      {help.isError && <p role="alert" className="text-sm text-destructive">{t('Could not send. Try again.')}</p>}
      <Button className="h-12 w-full rounded-full text-base" disabled={!checked || help.isPending} onClick={() => help.mutate()}>
        {help.isPending && <Loader2 className="motion-safe:animate-spin" />} {t('Send my piece')}
      </Button>
    </div>
  );
}
