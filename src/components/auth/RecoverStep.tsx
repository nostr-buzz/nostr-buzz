import { NSecSigner } from '@nostrify/nostrify';
import { hexToBytes } from '@noble/hashes/utils.js';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Loader2, Share2 } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useState } from 'react';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { PeoplePicker } from '@/components/social/PeoplePicker';
import { Button } from '@/components/ui/button';
import { DialogBody, DialogFooter } from '@/components/ui/dialog';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { useLoginActions } from '@/hooks/useLoginActions';
import { recoveryQuery } from '@/hooks/useRecovery';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import {
  ANSWER_RELAYS, canRecover, endRequest, joinPieces, largestSet, openRequest, readAnswers, recoveryCode, recoveryLink,
  type RecoveryRequest, requestPubkey, startRequest,
} from '@/lib/recovery';
import { queryRelays } from '@/lib/social/queryRelays';

const number = (value: number) => new Intl.NumberFormat(locale()).format(value);

/** Getting back into an account whose key is lost, with the help of its recovery friends. */
export function RecoverStep({ onDone }: { onDone(): void }) {
  // Friends may take days: the request waits on this device until it is done or dropped.
  const [request, setRequest] = useState(openRequest);
  return request
    ? <Waiting key={request.secret} request={request} onDone={onDone} onDrop={() => { endRequest(); setRequest(undefined); }} />
    : <WhichAccount onChosen={(owner) => setRequest(startRequest(owner))} />;
}

function WhichAccount({ onChosen }: { onChosen: (owner: string) => void }) {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const [people, setPeople] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const owner = people[0];

  const next = async () => {
    if (!owner) return;
    setBusy(true);
    setError('');
    try {
      const event = await queryClient.fetchQuery({ ...recoveryQuery(nostr, owner), staleTime: 0, retry: false });
      if (canRecover(event ?? undefined)) return onChosen(owner);
      setError(t('This account has no recovery friends.'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Could not reach the relays. Try again.'));
    }
    setBusy(false);
  };

  return (
    <>
      <DialogBody className="min-h-64 space-y-3">
        <p className="text-sm text-muted-foreground">{t('Find the account you lost.')}</p>
        <PeoplePicker people={people} max={1} onChange={(found) => { setPeople(found); setError(''); }} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogBody>
      <DialogFooter>
        <Button type="button" disabled={!owner || busy} onClick={() => void next()} className="h-12 w-full rounded-full text-base">
          {busy && <Loader2 className="motion-safe:animate-spin" />} {t('Continue')}
        </Button>
      </DialogFooter>
    </>
  );
}

function Waiting({ request, onDone, onDrop }: { request: RecoveryRequest; onDone(): void; onDrop(): void }) {
  const { nostr } = useNostr();
  const { toast } = useToast();
  const login = useLoginActions();
  const { owner } = request;
  const asker = useMemo(() => requestPubkey(request), [request]);
  const link = recoveryLink(owner, asker);
  const code = useQuery({ queryKey: ['recovery-code', owner, asker], staleTime: Infinity, queryFn: () => recoveryCode(owner, asker) });
  // The answers stay in this query and go with it: they are worth as much as the key.
  const answers = useQuery({
    queryKey: ['recovery-answers', asker],
    refetchInterval: 5000,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const wraps = await queryRelays(nostr, ANSWER_RELAYS, [{ kinds: [1059], '#p': [asker], limit: 50 }], signal, { grace: 1000, max: 6000 });
      return readAnswers(wraps, new NSecSigner(hexToBytes(request.secret)));
    },
    // What one relay had a moment ago may be missing from a slower round.
    structuralSharing: (before, now) => {
      const known = new Map((Array.isArray(before) ? before as Awaited<ReturnType<typeof readAnswers>> : []).map((answer) => [answer.friend, answer]));
      for (const answer of now as Awaited<ReturnType<typeof readAnswers>>) known.set(answer.friend, answer);
      return [...known.values()];
    },
  });
  const helped = largestSet(answers.data ?? []);
  const need = helped[0]?.piece.need;

  const open = useEffectEvent(async (gone: () => boolean) => {
    const nsec = await joinPieces(owner, answers.data ?? []);
    if (!nsec || gone()) return;
    login.nsec(nsec);
    endRequest();
    toast({ title: t('Your account is back 🐝'), description: t('Now keep a copy of your key.') });
    onDone();
  });
  useEffect(() => {
    let left = false;
    void open(() => left);
    return () => { left = true; };
  }, [answers.data]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast({ title: t('Link copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  return (
    <>
      <DialogBody className="space-y-4 text-center">
        <div className="flex items-center justify-center gap-2 font-semibold">
          <UserAvatar pubkey={owner} className="size-8" /> <AuthorName pubkey={owner} className="min-w-0 truncate" />
        </div>
        <p className="text-sm text-muted-foreground">{t('Send this link to your recovery friends, then call them.')}</p>
        <QRCodeCanvas value={link} size={168} className="mx-auto rounded-2xl" />
        <div className="rounded-xl bg-muted px-3 py-2">
          <p className="text-xs text-muted-foreground">{t('Read them this code')}</p>
          <p dir="ltr" className="min-h-8 font-mono text-2xl font-semibold tracking-wider">{code.data}</p>
        </div>
        <div role="status" className="space-y-2">
          {helped.length > 0 && (
            <ul className="flex flex-wrap justify-center gap-2">
              {helped.map(({ friend }) => (
                <li key={friend} className="inline-flex max-w-full items-center gap-2 rounded-full border bg-muted/50 py-0.5 ps-1 pe-3 text-sm">
                  <UserAvatar pubkey={friend} className="size-7" /><AuthorName pubkey={friend} className="min-w-0 truncate" />
                  <Check aria-hidden="true" className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                </li>
              ))}
            </ul>
          )}
          <p className="flex items-center justify-center gap-2 text-sm font-medium">
            <Loader2 aria-hidden="true" className="size-4 text-primary motion-safe:animate-spin" />
            {need ? tf('{n} of {total} friends helped', { n: number(helped.length), total: number(need) }) : t('Waiting for your friends…')}
          </p>
          <p className="text-xs text-muted-foreground">{t('You can close this and come back on this device.')}</p>
        </div>
      </DialogBody>
      <DialogFooter className="flex-col gap-2 sm:flex-col">
        <div className="flex w-full gap-2">
          <Button type="button" variant={typeof navigator.share === 'function' ? 'outline' : 'default'} onClick={() => void copy()} className="h-12 flex-1 rounded-full"><Copy /> {t('Copy link')}</Button>
          {typeof navigator.share === 'function' && (
            <Button type="button" onClick={() => void navigator.share({ title: 'nostr.buzz', url: link }).catch(() => undefined)} className="h-12 flex-1 rounded-full"><Share2 /> {t('Share')}</Button>
          )}
        </div>
        <Button type="button" variant="ghost" onClick={onDrop} className="h-11 w-full rounded-full text-muted-foreground">{t('Start over')}</Button>
      </DialogFooter>
    </>
  );
}
