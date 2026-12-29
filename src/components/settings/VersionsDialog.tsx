import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, RotateCcw } from 'lucide-react';
import { useId, useState } from 'react';

import { RelativeTime } from '@/components/RelativeTime';
import { LoadingRows } from '@/components/loading/ContentSkeletons';
import { BlobImage } from '@/components/media/BlobMedia';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { GLOBAL_RELAYS, useSocialRelays } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { rememberAuthor } from '@/lib/authorCache';
import { DISCOVERY_RELAYS, uniqueRelays } from '@/lib/dm/relays';
import { locale, t, tf } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';
import { queryRelays } from '@/lib/social/queryRelays';
import { HISTORY_RELAYS, keepVersion, keptVersions, profileLine, VERSIONED_KINDS, versionAddress, versionChange, type VersionedKind, versionedLabel } from '@/lib/versions';

const number = (value: number) => value.toLocaleString(locale());

function Version({ event, current, busy, onRestore }: { event: NostrEvent; current: NostrEvent; busy: boolean; onRestore: () => void }) {
  const now = event.id === current.id;
  const profile = event.kind === 0 ? profileLine(event) : undefined;
  const change = versionChange(event, current);
  const title = event.tags.find(([name]) => name === 'title')?.[1];
  const picture = sanitizeUrl(profile?.picture);
  const same = !now && (profile ? event.content === current.content : !change.extra && !change.missing && event.content === current.content);
  return (
    <li className="flex min-h-16 items-center gap-3 py-2.5">
      {profile && <span className="size-10 shrink-0 overflow-hidden rounded-full bg-muted">{picture && <BlobImage src={picture} variant="avatar" className="size-full" imgClassName="size-full object-cover" />}</span>}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium" dir="auto">{profile ? profile.name ?? t('No name') : title ? `${title} · ${number(change.count)}` : change.count === 1 ? t('1 entry') : tf('{n} entries', { n: number(change.count) })}</p>
        {profile?.about && <p className="truncate text-sm text-muted-foreground" dir="auto">{profile.about}</p>}
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <RelativeTime seconds={event.created_at} />
          {!profile && !now && change.extra > 0 && <span dir="ltr" className="text-emerald-700 tabular-nums dark:text-emerald-400">+{number(change.extra)}</span>}
          {!profile && !now && change.missing > 0 && <span dir="ltr" className="text-red-700 tabular-nums dark:text-red-400">−{number(change.missing)}</span>}
        </p>
      </div>
      {now ? <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold">{t('In use')}</span>
        : <Button type="button" variant="outline" size="sm" className="shrink-0 rounded-full pointer-coarse:h-11" disabled={busy || same} onClick={onRestore}>{busy ? <Loader2 className="motion-safe:animate-spin" /> : <RotateCcw />} {t('Restore')}</Button>}
    </li>
  );
}

/** The profile and each list as they were before, to go back to. */
export function VersionsDialog({ onClose }: { onClose: () => void }) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { updateConfig } = useAppContext();
  const client = useQueryClient();
  const { mutateAsync: publish } = useNostrPublish();
  const { toast } = useToast();
  const own = useSocialRelays(true);
  const [kind, setKind] = useState<VersionedKind>(0);
  const id = useId();
  const me = user?.pubkey ?? '';
  const relays = uniqueRelays([...own, ...DISCOVERY_RELAYS, ...GLOBAL_RELAYS, ...(kind === 3 ? HISTORY_RELAYS : [])]);
  const query = useQuery({
    queryKey: ['versions', me, kind],
    enabled: !!me,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const [kept, found] = await Promise.all([
        keptVersions(me, kind), queryRelays(nostr, relays, [{ kinds: [kind], authors: [me], limit: 100 }], signal, { grace: 4000, max: 8000 }),
      ]);
      const all = new Map([...kept, ...found.filter((event) => event.kind === kind && event.pubkey === me)].map((event) => [event.id, event]));
      return [...all.values()].sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
    },
  });
  const newest = new Map<string, NostrEvent>();
  for (const event of query.data ?? []) if (!newest.has(versionAddress(event))) newest.set(versionAddress(event), event);

  const restore = useMutation({
    mutationFn: async (version: NostrEvent) => {
      const current = newest.get(versionAddress(version));
      // What it replaces stays here too, so going back can be undone.
      if (current) await keepVersion(current);
      const tags = version.tags.filter(([name]) => name !== 'client');
      return publish({ kind: version.kind, content: version.content, tags, created_at: Math.max(Math.floor(Date.now() / 1000), (current?.created_at ?? 0) + 1) });
    },
    onSuccess: async (event) => {
      if (event.kind === 0) rememberAuthor(client, event.pubkey, event);
      if (event.kind === 10002) {
        const list = event.tags.filter(([name, url]) => name === 'r' && url).map(([, url, marker]) => ({ url, read: !marker || marker === 'read', write: !marker || marker === 'write' }));
        if (list.length) updateConfig((config) => ({ ...config, relayMetadata: { relays: list, updatedAt: event.created_at } }));
      }
      client.setQueryData<NostrEvent[]>(['versions', me, kind], (old = []) => [event, ...old]);
      toast({ title: t('Restored') });
      await client.invalidateQueries({ predicate: ({ queryKey: [first] }) => first !== 'versions' });
    },
    onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && !restore.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Earlier versions')}</DialogTitle>
          <DialogDescription>{t('Kept on this device and by relays')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <Label htmlFor={id} className="sr-only">{t('What to look at')}</Label>
          <Combobox id={id} value={String(kind)} onValueChange={(value) => setKind(Number(value) as VersionedKind)} options={VERSIONED_KINDS.map((value) => ({ value: String(value), label: versionedLabel(value) }))} />
          {query.isPending ? <LoadingRows count={3} /> : !query.data?.length ? (
            <div className="rounded-2xl border border-dashed px-6 py-10 text-center text-muted-foreground">{t('Nothing found.')}</div>
          ) : (
            <ul className="divide-y">
              {query.data.map((event) => (
                <Version key={event.id} event={event} current={newest.get(versionAddress(event))!} busy={restore.isPending && restore.variables?.id === event.id} onRestore={() => restore.mutate(event)} />
              ))}
            </ul>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
