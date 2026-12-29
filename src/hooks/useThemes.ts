import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { GLOBAL_RELAYS, useSocialRelays, useVisible } from '@/hooks/useSocial';
import { nowSeconds } from '@/lib/dm/nip17';
import { uniqueRelays } from '@/lib/dm/relays';
import { latestByAddress } from '@/lib/social/lists';
import { queryRelays } from '@/lib/social/queryRelays';
import { type LookTheme, PROFILE_THEME, readTheme, THEME_DEFINITION, themeTags } from '@/lib/social/themes';
import { visitTheme } from '@/lib/themeStage';

/** Looks seen before, by person: their page has its colours from the first frame. */
const SEEN_KEY = 'nostr-buzz:profile-looks';
const MAX_SEEN = 60;
type Seen = Record<string, string[][] | null>;

function readSeen(): Seen {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Seen : {};
  } catch {
    return {};
  }
}

function seenTheme(pubkey: string): LookTheme | undefined {
  const tags = readSeen()[pubkey];
  return Array.isArray(tags) && tags.every((tag) => Array.isArray(tag) && tag.every((part) => typeof part === 'string')) ? readTheme(tags) : undefined;
}

function rememberTheme(pubkey: string, tags: string[][] | undefined) {
  const { [pubkey]: before, ...others } = readSeen();
  if (!tags && !before) return;
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries([...(tags ? [[pubkey, tags] as const] : []), ...Object.entries(others)].slice(0, MAX_SEEN))));
  } catch { /* No room: asked for again next time. */ }
}

const themeKey = (pubkey: string) => ['profile-theme', pubkey] as const;

/** The look someone chose for their profile. */
export function useProfileTheme(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const relays = uniqueRelays([...useSocialRelays(true), ...GLOBAL_RELAYS]);
  const query = useQuery({
    queryKey: themeKey(pubkey ?? ''),
    enabled: !!pubkey,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const found = (await queryRelays(nostr, relays, [
        { kinds: [PROFILE_THEME], authors: [pubkey!], limit: 1 },
        { kinds: [5], authors: [pubkey!], '#k': [String(PROFILE_THEME)], limit: 5 },
      ], signal, { grace: 600 })).filter((event) => event.pubkey === pubkey);
      const newest = found.filter((event) => event.kind === PROFILE_THEME).sort((a, b) => b.created_at - a.created_at)[0];
      const removed = newest && found.some((event) => event.kind === 5 && event.created_at >= newest.created_at
        && event.tags.some(([name, value]) => (name === 'e' && value === newest.id) || (name === 'a' && value === `${PROFILE_THEME}:${pubkey}:`)));
      const event = removed || (newest && !readTheme(newest.tags)) ? null : newest ?? null;
      rememberTheme(pubkey!, event?.tags);
      return event;
    },
  });
  const theme = useMemo(() => {
    if (!pubkey) return undefined;
    return query.data === undefined ? seenTheme(pubkey) : query.data ? readTheme(query.data.tags) : undefined;
  }, [pubkey, query.data]);
  return { theme, event: query.data ?? undefined, ready: query.isSuccess };
}

/** Draws the app in this person's look while their page is open. */
export function useVisitTheme(theme: LookTheme | undefined) {
  const { settings } = useChatSettings();
  const shown = settings.profileThemes ? theme : undefined;
  useEffect(() => shown && visitTheme(shown), [shown]);
}

/** Looks people have published, newest first. */
export function useThemeGallery() {
  const { nostr } = useNostr();
  const relays = uniqueRelays([...useSocialRelays(), ...GLOBAL_RELAYS]);
  const query = useQuery({
    queryKey: ['theme-gallery', relays],
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => latestByAddress(await queryRelays(nostr, relays, [{ kinds: [THEME_DEFINITION], limit: 150 }], signal)),
  });
  const events = useVisible(query.data);
  const themes = useMemo(() => events.flatMap((event) => {
    const theme = readTheme(event.tags);
    return theme?.title && !theme.credit ? [{ event, theme }] : [];
  }), [events]);
  return { ...query, themes };
}

/** Changing one's own look: in the app, on the profile, and in the gallery. */
export function useThemeActions() {
  const { user } = useCurrentUser();
  const { updateSettings } = useChatSettings();
  const { mutateAsync: publish } = useNostrPublish();
  const client = useQueryClient();

  const keep = (pubkey: string, event: NostrEvent | null) => {
    rememberTheme(pubkey, event?.tags);
    client.setQueryData(themeKey(pubkey), event);
  };
  const wearOnProfile = useMutation({
    mutationFn: async ({ theme, current }: { theme: LookTheme | undefined; current?: NostrEvent }) => {
      const pubkey = user!.pubkey;
      const created_at = Math.max(nowSeconds(), (current?.created_at ?? 0) + 1);
      if (theme) {
        const { credit } = theme;
        const others = credit && credit.pubkey !== pubkey ? credit : undefined;
        keep(pubkey, await publish({ kind: PROFILE_THEME, content: '', created_at, tags: [
          ...themeTags(theme),
          ...(others?.address ? [['a', others.address]] : []), ...(others ? [['p', others.pubkey]] : []),
          ['alt', 'Active profile theme'],
        ] }));
      } else {
        await publish({ kind: 5, content: '', created_at, tags: [...(current ? [['e', current.id]] : []), ['a', `${PROFILE_THEME}:${pubkey}:`], ['k', String(PROFILE_THEME)]] });
        keep(pubkey, null);
      }
    },
  });
  const share = useMutation({
    mutationFn: async (theme: LookTheme & { title: string }) => {
      const slug = theme.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'theme';
      await publish({ kind: THEME_DEFINITION, content: '', tags: [['d', `${slug}-${nowSeconds().toString(36)}`], ...themeTags(theme), ['alt', `Custom theme: ${theme.title}`]] });
      await client.invalidateQueries({ queryKey: ['theme-gallery'] });
    },
  });
  return {
    /** The app's own look, on all of this account's devices. */
    wearInApp: (theme: LookTheme | undefined) => updateSettings({ look: theme ? JSON.stringify(themeTags(theme)) : '' }),
    wearOnProfile, share,
  };
}
