import { SwitchIndicator } from '@/components/ui/switch';
import { NIP05, type NostrMetadata } from '@nostrify/nostrify';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bookmark, Loader2, Megaphone, ScanLine, Search, Users, X } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { type ContactProfile as Candidate, useContactProfiles } from '@/hooks/useContactProfiles';
import { useFollows } from '@/hooks/useFollows';
import { useDebounced, useProfileSearch } from '@/hooks/useProfileSearch';
import { useToast } from '@/hooks/useToast';
import { chatPath } from '@/lib/chatPath';
import { conversationIdFromParticipants } from '@/lib/dm/conversation';
import { displayName, shortNpub } from '@/lib/format';

import { t, tf } from '@/lib/i18n';
import { nicknameOf } from '@/lib/nicknames';
const HEX64 = /^[0-9a-f]{64}$/;

/** A phone or tablet: focusing a field there raises the on-screen keyboard. */
const touchScreen = () => window.matchMedia('(pointer: coarse)').matches;
/** Turns "npub…", "nprofile…", hex or "name@domain" into a pubkey. */
function useResolvedIdentifier(input: string) {
  const value = input.trim();
  const isNip05 = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || /^[a-z0-9-]+\.[a-z]{2,}$/i.test(value);

  const direct = useMemo(() => {
    if (HEX64.test(value)) return value;
    try {
      const decoded = nip19.decode(value.replace(/^nostr:/, ''));
      if (decoded.type === 'npub') return decoded.data;
      if (decoded.type === 'nprofile') return decoded.data.pubkey;
    } catch {
      // not bech32
    }
    return undefined;
  }, [value]);

  const nip05 = useQuery({
    queryKey: ['nip05', value.toLowerCase()],
    enabled: !direct && isNip05,
    staleTime: 10 * 60 * 1000,
    retry: false,
    queryFn: async ({ signal }) => {
      const pointer = await NIP05.lookup(value, { signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]) });
      return pointer.pubkey;
    },
  });

  return { pubkey: direct ?? nip05.data, loading: nip05.isFetching, isIdentifier: !!direct || isNip05 };
}

function matches(candidate: Candidate, needle: string): boolean {
  const m = candidate.metadata;
  return [nicknameOf(candidate.pubkey), m?.display_name, m?.name, m?.nip05].some((field) => field?.toLowerCase().includes(needle));
}

/** Each gets an invite of their own; a link brings in any number. */
const GROUP_MEMBER_LIMIT = 100;

/** "Pick people" mode, e.g. adding members to an existing group. */
interface PickOptions {
  title: string;
  confirmLabel: string;
  /** Something to know before picking. */
  note?: string;
  /** People who can't be picked (already members). */
  exclude: string[];
  /** How many can be picked. */
  max?: number;
  onConfirm: (pubkeys: string[]) => Promise<void>;
}

interface NewChatDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pick?: PickOptions;
  /** Shows a "Scan QR code" shortcut that calls this (after the dialog closes). */
  onScan?: () => void;
}

export function NewChatDialog({ open, onOpenChange, pick, onScan }: NewChatDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent flush className="flex h-[min(42rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden sm:max-w-md"
        onOpenAutoFocus={(event) => {
          // As in ForwardDialog: on a phone, focusing the search box raised the keyboard while the
          // sheet slid in, and the sheet jumped with it. The keyboard comes up when they tap the box.
          if (!touchScreen()) return;
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true });
        }}>
        {open && <NewChatPanel onDone={() => onOpenChange(false)} pick={pick} onScan={onScan} />}
      </DialogContent>
    </Dialog>
  );
}

function NewChatPanel({ onDone, pick, onScan }: { onDone: () => void; pick?: PickOptions; onScan?: () => void }) {
  const { user } = useCurrentUser();
  const { conversations, createGroup: createNostrGroup } = useDM();
  const { toast } = useToast();
  const navigate = useNavigate();
  const follows = useFollows(user?.pubkey);
  const contacts = useContactProfiles(follows.data?.slice(0, 600));

  const [mode, setMode] = useState<'direct' | 'group' | 'channel'>(pick ? 'group' : 'direct');
  /** Picking people: for a group, a channel or the caller. */
  const picking = mode !== 'direct';
  const channel = mode === 'channel' && !pick;
  const [input, setInput] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [busy, setBusy] = useState(false);

  const term = useDebounced(input.trim(), 350);
  const resolved = useResolvedIdentifier(term);
  const remote = useProfileSearch(term, !resolved.isIdentifier);
  const me = user?.pubkey ?? '';

  const recent = useMemo(
    () =>
      conversations
        .filter((c) => !c.isGroup && !c.isSelf)
        .slice(0, 8)
        .map((c) => c.participants[0]),
    [conversations],
  );

  const results = useMemo((): { section: string; items: Candidate[] }[] => {
    const needle = term.toLowerCase();
    const seen = new Set<string>([me, ...(pick?.exclude ?? [])]);
    const take = (items: Candidate[]) =>
      items.filter((item) => {
        if (seen.has(item.pubkey)) return false;
        seen.add(item.pubkey);
        return true;
      });

    if (!needle) {
      return [
        { section: t('Recent'), items: take(recent.map((pubkey) => ({ pubkey }))) },
        { section: t('Following'), items: take(contacts.data ?? []) },
      ].filter((group) => group.items.length > 0);
    }

    const sections: { section: string; items: Candidate[] }[] = [];
    if (resolved.pubkey) sections.push({ section: t('Nostr user'), items: take([{ pubkey: resolved.pubkey }]) });
    sections.push({ section: t('Following'), items: take((contacts.data ?? []).filter((c) => matches(c, needle)).slice(0, 30)) });
    sections.push({ section: t('Everyone on Nostr'), items: take(remote.data ?? []) });
    return sections.filter((group) => group.items.length > 0);
  }, [term, me, pick?.exclude, recent, contacts.data, resolved.pubkey, remote.data]);

  const openChat = (pubkey: string) => {
    navigate(chatPath(conversationIdFromParticipants([pubkey], me)));
    onDone();
  };

  const toggle = (pubkey: string) => {
    setSelected((current) =>
      current.includes(pubkey)
        ? current.filter((p) => p !== pubkey)
        : current.length >= (pick?.max ?? GROUP_MEMBER_LIMIT)
          ? current
          : [...current, pubkey],
    );
  };

  const confirm = async () => {
    // A channel can start empty and grow by link.
    if ((selected.length === 0 && !channel) || busy) return;
    setBusy(true);
    try {
      if (pick) {
        await pick.onConfirm(selected);
        onDone();
        return;
      }
      const groupId = await createNostrGroup({ name: groupName, members: selected, channel });
      navigate(chatPath(groupId));
      onDone();
    } catch (error) {
      toast({
        title: pick ? t('Could not add members') : channel ? t('Could not create channel') : t('Could not create group'),
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const searching = (term !== input.trim() && input.trim().length > 0) || resolved.loading || remote.isFetching;
  const loadingContacts = follows.isLoading || contacts.isLoading;

  return (
    <>
      <DialogHeader className="border-b px-5 pt-5 pb-4 text-start">
        <div className="flex items-center gap-2">
          {picking && !pick && (
            <Button variant="ghost" size="icon-sm" aria-label={t('Back')} onClick={() => setMode('direct')}>
              <ArrowLeft />
            </Button>
          )}
          <DialogTitle className="font-display text-xl">
            {pick ? pick.title : channel ? t('New channel') : mode === 'group' ? t('New group') : t('New chat')}
          </DialogTitle>
        </div>
        <DialogDescription>{pick?.note ?? (channel ? t('Only admins post') : picking ? t('Pick people.') : t('Name, npub or NIP-05.'))}</DialogDescription>
      </DialogHeader>
      <DialogBody className="px-2 py-2">
        <div className="px-3 pb-2">
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus={!touchScreen()}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={t('name, npub1…, or you@domain.com')}
              aria-label={t('Search people')}
              dir="auto"
              className="h-11 rounded-xl ps-9"
            />
            {searching && <Loader2 className="absolute top-1/2 end-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />}
          </div>
          {picking && (
            <>
              {!pick && (
                <Input
                  value={groupName}
                  onChange={(event) => setGroupName(event.target.value)}
                  placeholder={channel ? t('Channel name') : t('Group name')}
                  aria-label={channel ? t('Channel name') : t('Group name')}
                  dir="auto"
                  maxLength={80}
                  className="mt-2 h-11 rounded-xl"
                />
              )}
              {selected.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {selected.map((pubkey) => (
                    <SelectedChip key={pubkey} pubkey={pubkey} onRemove={() => toggle(pubkey)} />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        {mode === 'direct' && !term && (
          <div className="mb-1 space-y-0.5">
            <ActionRow icon={<Users className="size-5" />} label={t('New group')} onClick={() => setMode('group')} />
            <ActionRow icon={<Megaphone className="size-5" />} label={t('New channel')} onClick={() => setMode('channel')} />
            {onScan && (
              <ActionRow
                icon={<ScanLine className="size-5" />}
                label={t('Scan QR code')}
                onClick={() => {
                  onDone();
                  onScan();
                }}
              />
            )}
            <ActionRow
              icon={<Bookmark className="size-5" />}
              label={t('Saved messages')}
              onClick={() => {
                navigate(chatPath(me));
                onDone();
              }}
            />
          </div>
        )}

        {results.map((group) => (
          <section key={group.section} className="mb-2">
            <h3 className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{group.section}</h3>
            <ul>
              {group.items.map((candidate) => (
                <li key={candidate.pubkey}>
                  <PersonRow
                    candidate={candidate}
                    selectable={picking}
                    selected={selected.includes(candidate.pubkey)}
                    onClick={() => (picking ? toggle(candidate.pubkey) : openChat(candidate.pubkey))}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}

        {results.length === 0 && (loadingContacts || searching) && (
          <div className="space-y-1 px-1 py-2">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="flex items-center gap-3 px-2 py-2">
                <Skeleton className="size-10 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        )}

        {results.length === 0 && !loadingContacts && !searching && (
          <p className="px-6 py-10 text-center text-sm text-muted-foreground">
            {term ? t('No one found. Try an npub.') : t('Paste an npub to start.')}
          </p>
        )}
      </DialogBody>

      {picking && (
        <DialogFooter className="border-t p-4">
          <Button className="h-11 w-full rounded-xl" disabled={(selected.length === 0 && !channel) || (channel && !groupName.trim()) || busy} onClick={() => void confirm()}>
            {busy ? <Loader2 className="animate-spin" /> : channel ? <Megaphone /> : <Users />}
            {pick ? pick.confirmLabel : channel ? t('Create channel') : t('Create group')}
            {selected.length > 0 ? ` · ${selected.length}` : ''}
          </Button>
        </DialogFooter>
      )}
    </>
  );
}

function ActionRow({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start font-medium transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-primary text-primary-foreground">{icon}</span>
      {label}
    </button>
  );
}

function PersonRow({
  candidate,
  selectable,
  selected,
  onClick,
}: {
  candidate: Candidate;
  selectable: boolean;
  selected: boolean;
  onClick: () => void;
}) {
  // Recent chats and pasted npubs come without a profile: look it up.
  const author = useAuthor(candidate.metadata ? undefined : candidate.pubkey);
  const metadata = candidate.metadata ?? author.data?.metadata;
  const name = displayName(candidate.pubkey, metadata);
  const subtitle = metadata?.nip05 || shortNpub(candidate.pubkey);
  return (
    <button
      type="button"
      onClick={onClick}
      role={selectable ? 'switch' : undefined}
      aria-checked={selectable ? selected : undefined}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-start transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <UserAvatar pubkey={candidate.pubkey} className="size-10" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium" dir="auto">
          {name}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>
      </span>
      {selectable && <SwitchIndicator checked={selected} />}
    </button>
  );
}

function SelectedChip({ pubkey, onRemove }: { pubkey: string; onRemove: () => void }) {
  const queryClient = useQueryClient();
  const metadata = queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata;
  const name = displayName(pubkey, metadata);
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-accent py-0.5 pe-1 ps-0.5 text-sm">
      <UserAvatar pubkey={pubkey} className="size-6" />
      <span className="max-w-32 truncate" dir="auto">
        {name}
      </span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={tf('Remove {name}', { name })}
        // A 44px touch area around the small cross, without making the chip bigger.
        className="relative flex size-5 items-center justify-center rounded-full hover:bg-background/60 pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
      >
        <X className="size-3.5" />
      </button>
    </span>
  );
}
