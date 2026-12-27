import { ScrollArea } from '@/components/ui/scroll-area';
import { useNostr } from '@nostrify/react';
import { Check, KeyRound } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useRemoteSigner } from '@/hooks/useRemoteSigner';
import { t, tf } from '@/lib/i18n';
import {
  ALWAYS_ASK, appHost, kindLabel, listenRelays, permissionLabels, serveSigner, signerIsActive,
  type SignerAnswer, type SignerQuestion,
} from '@/lib/remoteSigner';

interface Waiting {
  id: number;
  question: SignerQuestion;
  answer(answer: SignerAnswer): void;
}

/** More questions than this at once are turned down without asking. */
const MAX_WAITING = 10;

/**
 * Answers other apps logged in with this account (Settings, Connected apps), while nostr.buzz is
 * open. One tab answers at a time; anything an app may not do yet is asked here first.
 */
export function RemoteSignerHost() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const account = user?.pubkey;
  const state = useRemoteSigner(account);
  const active = signerIsActive(state);
  const key = state?.key;
  const relays = state ? listenRelays(state).join(' ') : '';

  const signer = useRef(user?.signer);
  useEffect(() => {
    signer.current = user?.signer;
  }, [user?.signer]);

  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const counter = useRef({ next: 0, open: 0 });

  const ask = useCallback((question: SignerQuestion, signal: AbortSignal) => new Promise<SignerAnswer>((resolve, reject) => {
    if (counter.current.open >= MAX_WAITING || signal.aborted) {
      resolve({ allow: false, always: false });
      return;
    }
    counter.current.open++;
    let settled = false;
    const settle = () => {
      if (settled) return false;
      settled = true;
      counter.current.open--;
      signal.removeEventListener('abort', onAbort);
      setWaiting((list) => list.filter((entry) => entry !== item));
      return true;
    };
    const onAbort = () => {
      if (settle()) reject(signal.reason);
    };
    const item: Waiting = {
      id: ++counter.current.next,
      question,
      answer: (answer) => {
        if (settle()) resolve(answer);
      },
    };
    signal.addEventListener('abort', onAbort, { once: true });
    setWaiting((list) => [...list, item]);
  }), []);

  useEffect(() => {
    if (!account || !active || !key) return;
    const controller = new AbortController();
    const serve = () => serveSigner({ account, user: () => signer.current, pool: nostr, ask, signal: controller.signal });
    const run = typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request(`nostr-buzz:signer:${account}`, { signal: controller.signal }, serve)
      : serve();
    void run.catch(() => undefined);
    return () => controller.abort();
  }, [account, active, key, relays, nostr, ask]);

  const current = waiting[0];
  return current ? <SignerPrompt key={current.id} question={current.question} onAnswer={current.answer} /> : null;
}

function SignerPrompt({ question, onAnswer }: { question: SignerQuestion; onAnswer(answer: SignerAnswer): void }) {
  const [always, setAlways] = useState(false);
  const name = question.app.name ?? t('An app');
  const host = appHost(question.app);
  const title = question.type === 'connect'
    ? tf('{name} wants to connect', { name })
    : question.type === 'sign'
      ? tf('{name} wants to sign', { name })
      : question.type === 'decrypt'
        ? tf('{name} wants to read private messages', { name })
        : tf('{name} wants to send private messages', { name });
  const permissions = question.type === 'connect' ? permissionLabels(question.permissions) : [];
  const preview = question.type === 'sign' ? question.content.slice(0, 2000) : '';
  const reject = () => onAnswer({ allow: false, always: false });

  return (
    <AlertDialog open onOpenChange={(open) => !open && reject()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="overflow-hidden rounded-2xl bg-primary/10 text-primary">
            {question.app.image
              ? <img src={question.app.image} alt="" referrerPolicy="no-referrer" className="size-full object-cover" />
              : <KeyRound />}
          </AlertDialogMedia>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>
            {question.type === 'sign' ? kindLabel(question.kind) : (host ?? t('With your nostr.buzz account'))}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {(preview || permissions.length > 0 || question.type !== 'connect') && (
          <AlertDialogBody className="space-y-4 text-start">
            {preview && (
              <ScrollArea asChild>
                <p className="max-h-40 rounded-xl border bg-muted/50 px-3 py-2 text-sm whitespace-pre-wrap wrap-anywhere">
                  {preview}
                </p>
              </ScrollArea>
            )}
            {permissions.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium">{t('It asks to')}</p>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  {permissions.map((permission) => (
                    <li key={permission} className="flex items-center gap-2">
                      <Check className="size-4 shrink-0 text-primary" aria-hidden />
                      {permission}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {question.type !== 'connect' && !(question.type === 'sign' && ALWAYS_ASK.has(question.kind)) && (
              <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                <Switch checked={always} onCheckedChange={setAlways} />
                {question.type === 'sign' ? tf('Always allow: {kind}', { kind: kindLabel(question.kind) }) : t('Always allow')}
              </label>
            )}
          </AlertDialogBody>
        )}

        <AlertDialogFooter>
          <Button variant="outline" onClick={reject}>{t('Reject')}</Button>
          <Button onClick={() => onAnswer({ allow: true, always })}>
            {question.type === 'connect' ? t('Connect') : t('Allow')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
