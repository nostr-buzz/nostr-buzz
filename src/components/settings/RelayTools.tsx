import { useNostr } from '@nostrify/react';
import { Check, CopyPlus, Loader2, Plus, Search, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { SettingInline } from '@/components/settings/SettingInline';
import {
  AlertDialog, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { GLOBAL_RELAYS } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { DISCOVERY_RELAYS, uniqueRelays } from '@/lib/dm/relays';
import { locale, t, tf } from '@/lib/i18n';
import { type CopyProgress, copyToRelays, requestToVanish } from '@/lib/relayTools';
import { normalizeRelayUrl } from '@/lib/sanitize';

const hostOf = (relay: string) => relay.replace(/^wss:\/\//, '').replace(/\/$/, '');
const EVERYWHERE = 'all';
const number = (value: number) => value.toLocaleString(locale());

/** Adds a relay to the account's own list (NIP-65). */
export function AddRelayButton({ relay }: { relay: string }) {
  const { config, updateConfig } = useAppContext();
  const { mutateAsync: publish, isPending } = useNostrPublish();
  const { toast } = useToast();
  const { relays } = config.relayMetadata;
  const added = relays.some(({ url }) => normalizeRelayUrl(url) === relay);
  const add = async () => {
    const next = [...relays, { url: relay, read: true, write: true }];
    try {
      const event = await publish({
        kind: 10002, content: '',
        tags: next.filter(({ read, write }) => read || write).map(({ url, read, write }) => read && write ? ['r', url] : ['r', url, read ? 'read' : 'write']),
      });
      updateConfig((current) => ({ ...current, relayMetadata: { relays: next, updatedAt: event.created_at } }));
      toast({ title: t('Relay added') });
    } catch (error) {
      toast({ title: t('Could not save relays'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  };
  return (
    <Button variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" disabled={added || isPending} onClick={() => void add()}>
      {isPending ? <Loader2 className="motion-safe:animate-spin" /> : added ? <Check /> : <Plus />} {added ? t('One of your relays') : t('Add to my relays')}
    </Button>
  );
}

/** Below the relay list: find more, bring them all up to date, or have one forget the account. */
export function RelayTools() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const { toast } = useToast();
  const [progress, setProgress] = useState<CopyProgress>();
  const [erasing, setErasing] = useState(false);
  const running = useRef<AbortController>(undefined);
  useEffect(() => () => running.current?.abort(), []);
  if (!user) return null;
  const own = uniqueRelays(config.relayMetadata.relays.map(({ url }) => url));
  const targets = uniqueRelays(config.relayMetadata.relays.filter(({ write }) => write).map(({ url }) => url));

  const copy = async () => {
    const controller = new AbortController();
    running.current = controller;
    setProgress({ stage: 'reading', done: 0, total: own.length });
    try {
      const { sent, failed } = await copyToRelays(nostr, uniqueRelays([...own, ...GLOBAL_RELAYS]), targets, { me: user.pubkey, signer: user.signer, signal: controller.signal, onProgress: setProgress });
      const missed = failed.filter((relay) => targets.includes(relay));
      toast({
        title: sent ? tf('{n} copies sent', { n: number(sent) }) : missed.length ? t('Nothing could be copied') : t('Your relays already have everything'),
        description: missed.length ? tf('No answer from {names}', { names: missed.map(hostOf).join(', ') }) : undefined,
      });
    } catch (error) {
      if (!controller.signal.aborted) toast({ title: t('Could not copy your posts'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setProgress(undefined);
    }
  };

  return (
    <div className="divide-y border-t">
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <SettingInline label={t('Find a relay')} description={t('Relays that answer now')} />
        <Button asChild variant="secondary" className="shrink-0"><Link to="/social/library/relays"><Search /> {t('Browse')}</Link></Button>
      </div>
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <div className="min-w-0" aria-live="polite">
          <SettingInline label={t('Copy my posts to my relays')}
            description={!progress ? t('Each one gets what it is missing') : progress.stage === 'reading' ? tf('Reading {n} of {total}', { n: number(progress.done + 1), total: number(progress.total) }) : tf('Sent {n} of {total}', { n: number(progress.done), total: number(progress.total) })} />
        </div>
        {progress
          ? <Button variant="outline" className="shrink-0" onClick={() => running.current?.abort()}><Loader2 className="motion-safe:animate-spin" /> {t('Stop')}</Button>
          : <Button variant="outline" className="shrink-0" disabled={!targets.length} onClick={() => void copy()}><CopyPlus /> {t('Copy')}</Button>}
      </div>
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <SettingInline label={t('Erase me from a relay')} description={t('Everything you ever posted there')} />
        <Button variant="outline" className="shrink-0 text-destructive dark:text-red-400" onClick={() => setErasing(true)}><Trash2 /> {t('Erase')}</Button>
      </div>
      {erasing && <EraseDialog relays={own} onClose={() => setErasing(false)} />}
    </div>
  );
}

function EraseDialog({ relays, onClose }: { relays: string[]; onClose: () => void }) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const [target, setTarget] = useState(relays[0] ?? EVERYWHERE);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();
  const everywhere = target === EVERYWHERE;
  const word = everywhere ? 'ERASE EVERYTHING' : hostOf(target);

  const erase = async () => {
    if (!user) return;
    setBusy(true);
    try {
      const asked = everywhere ? uniqueRelays([...relays, ...GLOBAL_RELAYS, ...DISCOVERY_RELAYS]) : [target];
      const accepted = await requestToVanish(nostr, user.signer, asked, everywhere, '');
      if (!accepted.length) throw new Error(t('No relay accepted the request.'));
      toast({ title: t('Request sent'), description: tf('Accepted by {names}', { names: accepted.map(hostOf).join(', ') }) });
      onClose();
    } catch (error) {
      toast({ title: t('Could not send'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      setBusy(false);
    }
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Erase me from a relay')}</AlertDialogTitle>
          <AlertDialogDescription>{t('This cannot be undone. Your posts, profile and messages there are gone, and older ones can never go back.')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogBody className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor={`${id}r`}>{t('Relay')}</Label>
            <Combobox id={`${id}r`} value={target} onValueChange={(next) => { setTarget(next); setTyped(''); }}
              options={[...relays.map((relay) => ({ value: relay, label: hostOf(relay) })), { value: EVERYWHERE, label: t('Every relay') }]} />
          </div>
          {everywhere && <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{t('This ends your account on Nostr. Do it only if you never want to use it again.')}</p>}
          <div className="space-y-2">
            <Label htmlFor={`${id}w`}>{tf('Type {word} to confirm', { word })}</Label>
            <Input id={`${id}w`} value={typed} dir="ltr" autoComplete="off" spellCheck={false} onChange={(event) => setTyped(event.target.value)} />
          </div>
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t('Cancel')}</AlertDialogCancel>
          <Button variant="destructive" disabled={busy || typed.trim() !== word} onClick={() => void erase()}>{busy && <Loader2 className="motion-safe:animate-spin" />}{t('Erase')}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
