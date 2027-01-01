import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';

import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useSavedReplies } from '@/hooks/useSavedReplies';
import { useSocialRelays } from '@/hooks/useSocial';
import { setSavedReplies } from '@/lib/savedReplies';
import { queryRelays } from '@/lib/social/queryRelays';
import {
  blobOf, changedHere, hashOf, loadMeta, newerRemote, parseBlob, pickSettings, saveMeta,
  SYNC_D, SYNC_FIELDS, SYNC_KIND, type SyncBlob, type SyncedChatPrefs, type SyncMeta, type SyncValues,
} from '@/lib/settingsSync';

/** Changes wait this long, so a run of taps is saved once. */
const SAVE_DELAY = 4000;

function SyncRunner({ me }: { me: string }) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { settings, updateSettings } = useChatSettings();
  const { syncedPrefs, applySyncedPrefs } = useDM();
  const { mutateAsync: publishEvent } = useNostrPublish();
  const queryClient = useQueryClient();
  const relays = useSocialRelays(true);
  const signer = user?.signer;
  const meta = useRef<SyncMeta | undefined>(undefined);
  /** The first answer from the relays has been taken in: only then do changes here count. */
  const [ready, setReady] = useState(false);
  /** Something here hasn't been saved yet. */
  const pending = useRef(false);
  /** What's saved can't be read (a refused prompt, another app's data): never write over it. */
  const blocked = useRef(false);

  const replies = useSavedReplies(me);
  const values = useMemo<SyncValues>(() => ({ settings: pickSettings(settings), replies, ...syncedPrefs }), [settings, replies, syncedPrefs]);

  const remote = useQuery({
    queryKey: ['settings-sync', me],
    refetchOnWindowFocus: true,
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
    queryFn: async ({ signal }): Promise<NostrEvent | null> => {
      const events = await queryRelays(nostr, relays, [{ kinds: [SYNC_KIND], authors: [me], '#d': [SYNC_D], limit: 1 }], signal, { grace: 1000, max: 6000 });
      return events
        .filter((event) => event.pubkey === me && event.tags.some(([name, value]) => name === 'd' && value === SYNC_D))
        .sort((a, b) => b.created_at - a.created_at)[0] ?? null;
    },
  });

  const take = useEffectEvent(async (event: NostrEvent | null) => {
    if (blocked.current || !signer?.nip44) return;
    // A first visit on this device: what's here counts as older than anything synced.
    const current: SyncMeta = meta.current ?? loadMeta(me) ?? {
      fields: Object.fromEntries(SYNC_FIELDS.map((field) => [field, { at: 0, hash: hashOf(values[field]) }])) as SyncMeta['fields'],
    };
    meta.current = current;
    const fromRemote = new Set<string>();
    // A part this version knows and the last one didn't may be in an event already seen.
    const unseen = SYNC_FIELDS.some((field) => !current.fields[field]);
    if (event && (event.id !== current.eventId || unseen)) {
      let blob: SyncBlob | undefined;
      try {
        blob = parseBlob(await signer.nip44.decrypt(me, event.content));
      } catch {
        blob = undefined;
      }
      if (!blob) {
        blocked.current = true;
        return;
      }
      for (const field of Object.keys(blob.fields)) fromRemote.add(field);
      for (const field of newerRemote(current, blob)) {
        if (field === 'settings') {
          const part = blob.fields.settings;
          if (!part) continue;
          updateSettings(part.value);
          current.fields.settings = { at: part.at, hash: hashOf({ ...values.settings, ...part.value }) };
        } else if (field === 'replies') {
          const part = blob.fields.replies;
          if (!part) continue;
          try {
            setSavedReplies(me, part.value);
          } catch {
            // No room here: what was saved elsewhere stays as it is, and the next visit tries again.
            blocked.current = true;
            return;
          }
          current.fields.replies = { at: part.at, hash: hashOf(part.value) };
        } else if (field === 'starred') {
          const part = blob.fields.starred;
          if (!part) continue;
          applySyncedPrefs({ starred: part.value });
          current.fields.starred = { at: part.at, hash: hashOf(part.value) };
        } else {
          const part = blob.fields[field];
          if (!part) continue;
          applySyncedPrefs({ [field]: part.value } as Partial<SyncedChatPrefs>);
          current.fields[field] = { at: part.at, hash: hashOf(part.value) };
        }
      }
      current.eventId = event.id;
    }
    // Parts never synced from anywhere: this device brings them.
    const now = Date.now();
    for (const field of SYNC_FIELDS) {
      const known = current.fields[field];
      if (known && known.at === 0 && !fromRemote.has(field)) {
        current.fields[field] = { ...known, at: now };
        pending.current = true;
      }
    }
    saveMeta(me, current);
    setReady(true);
  });

  useEffect(() => {
    if (remote.data !== undefined) void take(remote.data);
  }, [remote.data]);

  const save = useEffectEvent(async () => {
    const current = meta.current;
    if (!current || !signer?.nip44 || blocked.current) return;
    try {
      const content = await signer.nip44.encrypt(me, JSON.stringify(blobOf(current, values)));
      const event = await publishEvent({ kind: SYNC_KIND, content, tags: [['d', SYNC_D], ['alt', 'nostr.buzz settings (encrypted)']] });
      pending.current = false;
      current.eventId = event.id;
      saveMeta(me, current);
      queryClient.setQueryData(['settings-sync', me], event);
    } catch {
      // Not saved this time: the next change, or the next visit, tries again.
    }
  });

  // A change here is stamped now and saved after a moment.
  useEffect(() => {
    const current = meta.current;
    if (!ready || !current || blocked.current) return;
    const changed = changedHere(current, values);
    if (changed.length) {
      const now = Date.now();
      for (const field of changed) current.fields[field] = { at: now, hash: hashOf(values[field]) };
      saveMeta(me, current);
      pending.current = true;
    }
    if (!pending.current) return;
    const timer = setTimeout(() => void save(), SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [values, ready, me]);

  return null;
}

/**
 * Keeps chat settings and muted, pinned, archived and starred chats the same on every device the
 * account uses, in one event encrypted to the user (NIP-78). Off in Settings, or without NIP-44.
 */
export function SettingsSync() {
  const { user } = useCurrentUser();
  const { settings } = useChatSettings();
  if (!user || !settings.syncSettings || !user.signer.nip44) return null;
  return <SyncRunner key={user.pubkey} me={user.pubkey} />;
}
