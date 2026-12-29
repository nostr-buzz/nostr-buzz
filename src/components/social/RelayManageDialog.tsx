import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Loader2, LogOut, Plus, Trash2, X } from 'lucide-react';
import { nip19, verifyEvent } from 'nostr-tools';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { Link } from 'react-router-dom';

import { ProfileLink } from '@/components/ProfileLink';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import type { RelayInfo } from '@/lib/relayInfo';
import { askMembership, manageRelay } from '@/lib/relayTools';

const MEMBERS = 13534;
const ROLE = 33534;
const INVITE = 28935;
const HEX64 = /^[0-9a-f]{64}$/;
const ROWS = 50;

const hostOf = (relay: string) => relay.replace(/^wss?:\/\//, '').replace(/\/$/, '');
const tagOf = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1];

/** The relay's own word on its members and roles, signed with its own key (NIP-43). */
function useRelayMembers(relay: string, self: string | undefined) {
  const { nostr } = useNostr();
  return useQuery({
    queryKey: ['relay-members', relay, self],
    enabled: !!self,
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const events = (await nostr.relay(relay).query([{ kinds: [MEMBERS], authors: [self!], limit: 1 }, { kinds: [ROLE], authors: [self!], limit: 100 }], { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) }))
        .filter((event) => event.pubkey === self && verifyEvent(event)).sort((a, b) => b.created_at - a.created_at);
      const list = events.find(({ kind }) => kind === MEMBERS);
      const roles = new Map<string, { id: string; name: string; order: number }>();
      for (const event of events) {
        const id = event.kind === ROLE ? tagOf(event, 'd') : undefined;
        if (id && !roles.has(id)) roles.set(id, { id, name: tagOf(event, 'label') || id, order: Number(tagOf(event, 'order')) || 0 });
      }
      return {
        members: list ? list.tags.filter(([name, pubkey]) => name === 'member' && HEX64.test(pubkey ?? '')).map(([, pubkey, ...held]) => ({ pubkey, roles: held })) : undefined,
        roles: [...roles.values()].sort((a, b) => a.order - b.order),
      };
    },
  });
}

const failure = (error: unknown) => error instanceof Error ? error.message.replace(/^(?:restricted|blocked|invalid|error): ?/, '') : undefined;

/** Joining and leaving a relay that has members (NIP-43). */
export function RelayMembership({ relay, info }: { relay: string; info: RelayInfo }) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const client = useQueryClient();
  const query = useRelayMembers(relay, info.self);
  const [code, setCode] = useState('');
  const [leaving, setLeaving] = useState(false);
  const id = useId();
  const members = query.data?.members;
  const mine = members?.find(({ pubkey }) => pubkey === user?.pubkey);

  const change = useMutation({
    mutationFn: (invite?: string) => askMembership(nostr, relay, user!.signer, invite),
    onSuccess: (_, invite) => {
      toast({ title: invite ? t('You are in') : t('You left this relay') });
      setCode('');
      setLeaving(false);
      void client.invalidateQueries({ queryKey: ['relay-members', relay] });
    },
    onError: (error) => toast({ title: t('The relay said no'), description: failure(error), variant: 'destructive' }),
  });
  const invite = useMutation({
    mutationFn: async () => {
      const events = await nostr.relay(relay).query([{ kinds: [INVITE], limit: 1 }], { signal: AbortSignal.timeout(8000) });
      const claim = events.map((event) => tagOf(event, 'claim')).find(Boolean);
      if (!claim) throw new Error(t('This relay gives you no invite codes.'));
      await navigator.clipboard.writeText(claim);
    },
    onSuccess: () => toast({ title: t('Invite code copied') }),
    onError: (error) => toast({ title: t('No invite code'), description: failure(error), variant: 'destructive' }),
  });
  if (!user) return null;

  return (
    <section className="space-y-3 border-t py-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm text-muted-foreground">{t('Members')}{members && <span className="ms-1.5 tabular-nums">{members.length.toLocaleString(locale())}</span>}</h3>
        {mine && <span className="inline-flex items-center gap-1 text-sm font-medium"><Check aria-hidden="true" className="size-4 text-emerald-600 dark:text-emerald-400" />{t('You are a member')}</span>}
      </div>
      {mine ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" disabled={invite.isPending} onClick={() => invite.mutate()}>
            {invite.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Copy />} {t('Copy an invite code')}
          </Button>
          {/* Asked twice: coming back may need a new code. */}
          <Button variant={leaving ? 'destructive' : 'outline'} size="sm" className="rounded-full pointer-coarse:h-11" disabled={change.isPending} onClick={() => leaving ? change.mutate(undefined) : setLeaving(true)}>
            {change.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <LogOut />} {leaving ? t('Yes, leave') : t('Leave')}
          </Button>
        </div>
      ) : (
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (code.trim()) change.mutate(code.trim()); }}>
          <label htmlFor={id} className="sr-only">{t('Invite code')}</label>
          <Input id={id} value={code} dir="ltr" autoComplete="off" placeholder={t('Invite code')} onChange={(event) => setCode(event.target.value)} />
          <Button type="submit" variant="outline" disabled={!code.trim() || change.isPending}>{change.isPending && <Loader2 className="motion-safe:animate-spin" />}{t('Join')}</Button>
        </form>
      )}
    </section>
  );
}

/* ------------------------------------------ running a relay ----------------------------------------- */

type Subject = 'pubkey' | 'id' | 'ip' | 'kind' | 'code';
interface ListSpec { list: string; label: string; subject: Subject; add?: string; remove?: string; removeLabel?: string }

/** The lists a relay may let its owner change (NIP-86), each shown only when the relay offers it. */
const lists = (): ListSpec[] => [
  { list: 'listallowedpubkeys', label: t('Allowed people'), subject: 'pubkey', add: 'allowpubkey', remove: 'unallowpubkey' },
  { list: 'listbannedpubkeys', label: t('Banned people'), subject: 'pubkey', add: 'banpubkey', remove: 'unbanpubkey' },
  { list: 'listeventsneedingmoderation', label: t('Posts to review'), subject: 'id', add: undefined, remove: 'banevent', removeLabel: t('Ban') },
  { list: 'listallowedevents', label: t('Allowed posts'), subject: 'id', add: 'allowevent', remove: 'unallowevent' },
  { list: 'listbannedevents', label: t('Banned posts'), subject: 'id', add: 'banevent', remove: 'unbanevent' },
  { list: 'listallowedkinds', label: t('Allowed kinds'), subject: 'kind', add: 'allowkind', remove: 'disallowkind' },
  { list: 'listdisallowedkinds', label: t('Refused kinds'), subject: 'kind', add: 'disallowkind', remove: 'allowkind' },
  { list: 'listblockedips', label: t('Blocked addresses'), subject: 'ip', add: 'blockip', remove: 'unblockip' },
  { list: 'listclaims', label: t('Invite codes'), subject: 'code', add: 'createclaim', remove: 'deleteclaim' },
];

const HINTS: Record<Subject, string> = { pubkey: 'npub1…', id: 'nevent1…', ip: '203.0.113.7', kind: '1', code: '' };

/** What was typed, as the relay wants it. */
function readSubject(subject: Subject, raw: string): string | number | undefined {
  const value = raw.trim().replace(/^nostr:/, '');
  if (subject === 'kind') return /^\d{1,5}$/.test(value) && Number(value) <= 65_535 ? Number(value) : undefined;
  if (subject === 'ip') return /^[\da-f.:]{3,45}$/i.test(value) ? value : undefined;
  if (subject === 'code') return value || undefined;
  if (HEX64.test(value.toLowerCase())) return value.toLowerCase();
  try {
    const { type, data } = nip19.decode(value);
    if (subject === 'pubkey') return type === 'npub' ? data : type === 'nprofile' ? data.pubkey : undefined;
    return type === 'note' ? data : type === 'nevent' ? data.id : undefined;
  } catch {
    return undefined;
  }
}

interface Row { value: string | number; reason?: string }

function readRows(subject: Subject, result: unknown): Row[] {
  if (!Array.isArray(result)) return [];
  return result.flatMap((item: unknown): Row[] => {
    const record = item && typeof item === 'object' ? item as Record<string, unknown> : undefined;
    const value = record ? record[subject] : item;
    if (typeof value !== 'string' && typeof value !== 'number') return [];
    if ((subject === 'pubkey' || subject === 'id') && !HEX64.test(String(value))) return [];
    return [{ value, reason: typeof record?.reason === 'string' ? record.reason.slice(0, 200) || undefined : undefined }];
  });
}

function SubjectName({ subject, value }: { subject: Subject; value: string | number }) {
  if (subject === 'pubkey') {
    return <ProfileLink pubkey={String(value)} className="flex min-w-0 items-center gap-2 hover:underline"><UserAvatar pubkey={String(value)} className="size-7 shrink-0" /><AuthorName pubkey={String(value)} className="truncate" /></ProfileLink>;
  }
  if (subject === 'id') return <Link to={`/${nip19.neventEncode({ id: String(value) })}`} dir="ltr" className="block truncate font-mono text-sm hover:underline">{nip19.noteEncode(String(value))}</Link>;
  return <span dir="ltr" className="block truncate font-mono text-sm">{value}</span>;
}

type Call = (method: string, ...params: (string | number)[]) => Promise<unknown>;

function ManagedList({ relay, spec, can, call }: { relay: string; spec: ListSpec; can: (method: string) => boolean; call: Call }) {
  const { toast } = useToast();
  const client = useQueryClient();
  const id = useId();
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [wrong, setWrong] = useState(false);
  const [count, setCount] = useState(ROWS);
  const queryKey = ['relay-manage', relay];
  const query = useQuery({ queryKey: [...queryKey, spec.list], queryFn: async () => readRows(spec.subject, await call(spec.list)), retry: false });
  const change = useMutation({
    mutationFn: ({ method, params }: { method: string; params: (string | number)[] }) => call(method, ...params),
    onSuccess: () => { setTyped(''); setReason(''); return client.invalidateQueries({ queryKey }); },
    onError: (error) => toast({ title: t('The relay said no'), description: failure(error), variant: 'destructive' }),
  });
  const waiting = spec.list === 'listeventsneedingmoderation';
  const explains = spec.subject !== 'kind' && spec.subject !== 'code';
  const add = (event: FormEvent) => {
    event.preventDefault();
    const value = readSubject(spec.subject, typed);
    setWrong(value === undefined);
    if (value !== undefined) change.mutate({ method: spec.add!, params: [value, ...(explains && reason.trim() ? [reason.trim()] : [])] });
  };
  return (
    <div className="space-y-3">
      {spec.add && can(spec.add) && (
        <form onSubmit={add} className="space-y-2">
          <div className="flex gap-2">
            <Input id={id} aria-label={t('Add')} value={typed} dir="ltr" autoComplete="off" spellCheck={false} aria-invalid={wrong} placeholder={HINTS[spec.subject] || t('New code')} onChange={(event) => { setTyped(event.target.value); setWrong(false); }} />
            <Button type="submit" variant="outline" aria-label={t('Add')} disabled={!typed.trim() || change.isPending}>{change.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Plus />}</Button>
          </div>
          {explains && typed.trim() && <Input value={reason} dir="auto" maxLength={200} aria-label={t('Reason (optional)')} placeholder={t('Reason (optional)')} onChange={(event) => setReason(event.target.value)} />}
          {wrong && <p role="alert" className="text-sm text-destructive">{t('That does not look right.')}</p>}
        </form>
      )}
      {query.isPending ? <div aria-busy="true" className="space-y-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
        : query.isError ? <p className="text-sm text-destructive">{failure(query.error) ?? t("Couldn't load. Try again.")}</p>
        : !query.data.length ? <p className="rounded-xl border border-dashed px-6 py-8 text-center text-sm text-muted-foreground">{t('Nothing here yet.')}</p>
        : (
          <ul className="divide-y rounded-xl border">
            {query.data.slice(0, count).map(({ value, reason: why }) => (
              <li key={value} className="flex min-h-12 items-center gap-2 px-3 py-1.5">
                <div className="min-w-0 flex-1"><SubjectName subject={spec.subject} value={value} />{why && <p dir="auto" className="truncate text-sm text-muted-foreground">{why}</p>}</div>
                {waiting && can('allowevent') && <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Allow')} title={t('Allow')} disabled={change.isPending} onClick={() => change.mutate({ method: 'allowevent', params: [value] })}><Check /></Button>}
                {spec.remove && can(spec.remove) && <Button variant="ghost" size="icon" className="shrink-0 rounded-full text-muted-foreground" aria-label={spec.removeLabel ?? t('Remove')} title={spec.removeLabel ?? t('Remove')} disabled={change.isPending} onClick={() => change.mutate({ method: spec.remove!, params: [value] })}><X /></Button>}
              </li>
            ))}
          </ul>
        )}
      {(query.data?.length ?? 0) > count && <Button variant="ghost" className="w-full rounded-full" onClick={() => setCount(count + ROWS)}>{t('Show more')}</Button>}
    </div>
  );
}

function Details({ relay, info, can, call }: { relay: string; info: RelayInfo; can: (method: string) => boolean; call: Call }) {
  const { toast } = useToast();
  const client = useQueryClient();
  const id = useId();
  const fields = [
    { method: 'changerelayname', label: t('Name'), was: info.name ?? '' },
    { method: 'changerelaydescription', label: t('Description'), was: info.description ?? '' },
    { method: 'changerelayicon', label: t('Picture address'), was: info.icon ?? '' },
  ].filter(({ method }) => can(method));
  const [values, setValues] = useState<Record<string, string>>({});
  const changed = fields.filter(({ method, was }) => values[method] !== undefined && values[method].trim() !== was);
  const save = useMutation({
    mutationFn: async () => { for (const { method } of changed) await call(method, values[method].trim()); },
    onSuccess: () => { toast({ title: t('Saved') }); setValues({}); return client.invalidateQueries({ queryKey: ['relay-info', relay] }); },
    onError: (error) => toast({ title: t('The relay said no'), description: failure(error), variant: 'destructive' }),
  });
  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
      {fields.map(({ method, label, was }) => (
        <div key={method} className="space-y-2">
          <Label htmlFor={id + method}>{label}</Label>
          <Input id={id + method} dir="auto" value={values[method] ?? was} onChange={(event) => setValues({ ...values, [method]: event.target.value })} />
        </div>
      ))}
      <Button type="submit" className="w-full" disabled={!changed.length || save.isPending}>{save.isPending && <Loader2 className="motion-safe:animate-spin" />}{t('Save')}</Button>
    </form>
  );
}

/** Roles, and who has them. The relay publishes both itself (NIP-43). */
function Roles({ relay, info, can, call }: { relay: string; info: RelayInfo; can: (method: string) => boolean; call: Call }) {
  const { toast } = useToast();
  const client = useQueryClient();
  const query = useRelayMembers(relay, info.self);
  const [name, setName] = useState('');
  const [removing, setRemoving] = useState<string>();
  const [person, setPerson] = useState('');
  const [role, setRole] = useState<string>();
  const roles = query.data?.roles ?? [];
  const change = useMutation({
    mutationFn: ({ method, params }: { method: string; params: (string | number)[] }) => call(method, ...params),
    onSuccess: () => { setName(''); setPerson(''); setRemoving(undefined); return client.invalidateQueries({ queryKey: ['relay-members', relay] }); },
    onError: (error) => toast({ title: t('The relay said no'), description: failure(error), variant: 'destructive' }),
  });
  const pubkey = readSubject('pubkey', person);
  return (
    <div className="space-y-4">
      {can('createrole') && (
        <form className="flex gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) change.mutate({ method: 'createrole', params: [crypto.randomUUID().slice(0, 8), name.trim(), '', 40, roles.length + 1] });
        }}>
          <Input value={name} dir="auto" maxLength={40} aria-label={t('New role')} placeholder={t('New role')} onChange={(event) => setName(event.target.value)} />
          <Button type="submit" variant="outline" aria-label={t('Add')} disabled={!name.trim() || change.isPending}><Plus /></Button>
        </form>
      )}
      {query.isLoading ? <Skeleton className="h-12 w-full" /> : !roles.length ? <p className="rounded-xl border border-dashed px-6 py-8 text-center text-sm text-muted-foreground">{t('No roles yet.')}</p> : (
        <ul className="divide-y rounded-xl border">
          {roles.map((item) => {
            const held = (query.data?.members ?? []).filter((member) => member.roles.includes(item.id));
            return (
              <li key={item.id} className="px-3 py-1.5">
                <div className="flex min-h-10 items-center gap-2">
                  <span dir="auto" className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
                  {can('deleterole') && (removing === item.id
                    ? <Button variant="destructive" size="sm" className="rounded-full pointer-coarse:h-11" disabled={change.isPending} onClick={() => change.mutate({ method: 'deleterole', params: [item.id] })}>{t('Yes, delete')}</Button>
                    : <Button variant="ghost" size="icon" className="rounded-full text-muted-foreground" aria-label={tf('Remove {name}', { name: item.name })} onClick={() => setRemoving(item.id)}><Trash2 /></Button>)}
                </div>
                {held.slice(0, ROWS).map((member) => (
                  <div key={member.pubkey} className="flex min-h-10 items-center gap-2 ps-3">
                    <div className="min-w-0 flex-1"><SubjectName subject="pubkey" value={member.pubkey} /></div>
                    {can('unassignrole') && <Button variant="ghost" size="icon" className="rounded-full text-muted-foreground" aria-label={t('Remove')} disabled={change.isPending} onClick={() => change.mutate({ method: 'unassignrole', params: [member.pubkey, item.id] })}><X /></Button>}
                  </div>
                ))}
              </li>
            );
          })}
        </ul>
      )}
      {can('assignrole') && roles.length > 0 && (
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (pubkey && role) change.mutate({ method: 'assignrole', params: [pubkey, role] }); }}>
          <Input value={person} dir="ltr" autoComplete="off" spellCheck={false} aria-label={t('Give a role to')} placeholder="npub1…" onChange={(event) => setPerson(event.target.value)} />
          <div className="flex gap-2">
            <Combobox className="min-w-0 flex-1" aria-label={t('Role')} placeholder={t('Role')} value={role} onValueChange={setRole} options={roles.map((item) => ({ value: item.id, label: item.name }))} />
            <Button type="submit" variant="outline" disabled={!pubkey || !role || change.isPending}>{t('Give')}</Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** For whoever runs a relay: who may use it, what it takes, and how it introduces itself (NIP-86). */
export function RelayManageDialog({ relay, info, onClose }: { relay: string; info: RelayInfo; onClose: () => void }) {
  const { user } = useCurrentUser();
  const [chosen, setChosen] = useState<string>();
  const call: Call = (method, ...params) => manageRelay(relay, user!.signer, method, params);
  const methods = useQuery({
    queryKey: ['relay-methods', relay, user?.pubkey],
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const names = await call('supportedmethods');
      return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : [];
    },
  });
  const can = (method: string) => !!methods.data?.includes(method);
  const shown = lists().filter(({ list }) => can(list));
  const parts: { value: string; label: string; body: ReactNode }[] = [
    ...(['changerelayname', 'changerelaydescription', 'changerelayicon'].some(can) ? [{ value: 'details', label: t('Name and picture'), body: <Details relay={relay} info={info} can={can} call={call} /> }] : []),
    ...shown.map((spec) => ({ value: spec.list, label: spec.label, body: <ManagedList key={spec.list} relay={relay} spec={spec} can={can} call={call} /> })),
    ...(info.self && ['createrole', 'assignrole', 'deleterole'].some(can) ? [{ value: 'roles', label: t('Roles'), body: <Roles relay={relay} info={info} can={can} call={call} /> }] : []),
  ];
  const part = parts.find(({ value }) => value === chosen) ?? parts[0];
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Manage relay')}</DialogTitle>
          <DialogDescription dir="ltr" className="truncate">{hostOf(relay)}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {methods.isPending ? <div aria-busy="true" className="space-y-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-24 w-full" /></div>
            : !part ? (
              <div className="rounded-2xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
                <p>{t('Only the people who run this relay can manage it.')}</p>
                {methods.isError && <p dir="auto" className="mt-1 break-words">{failure(methods.error)}</p>}
                <Button variant="outline" className="mt-4 rounded-full" disabled={methods.isFetching} onClick={() => void methods.refetch()}>{t('Try again')}</Button>
              </div>
            ) : (
              <>
                <Combobox aria-label={t('What to manage')} value={part.value} onValueChange={setChosen} options={parts.map(({ value, label }) => ({ value, label }))} />
                {part.body}
              </>
            )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
