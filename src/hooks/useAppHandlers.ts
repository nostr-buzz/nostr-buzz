import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useSocialRelays } from '@/hooks/useSocial';
import { t } from '@/lib/i18n';
import {
  APP_HANDLER, APP_RECOMMENDATION, type AppHandler, countRecommendations, type Entity, handlerAddress, parseHandler,
  parseHandlerAddress, recommendedApps,
} from '@/lib/social/appHandlers';
import { queryRelays } from '@/lib/social/queryRelays';

const newestOf = (events: NostrEvent[], me: string) =>
  events.filter((event) => event.kind === APP_RECOMMENDATION && event.pubkey === me).sort((a, b) => b.created_at - a.created_at)[0];

/** Web apps that open events of `kind` (NIP-89): those people the account follows recommend, then others. */
export function useAppHandlers(kind: number | undefined, entity: Entity) {
  const { nostr } = useNostr();
  const me = useCurrentUser().user?.pubkey;
  const follows = useFollows(me).data;
  const relays = useSocialRelays(true);
  return useQuery({
    queryKey: ['social', 'app-handlers', kind, entity.code, me, follows?.length ?? 0, relays],
    enabled: kind !== undefined,
    staleTime: 10 * 60_000,
    queryFn: async ({ signal }): Promise<{ apps: AppHandler[]; mine: string[] }> => {
      if (kind === undefined) return { apps: [], mine: [] };
      const trusted = [...new Set([...(me ? [me] : []), ...(follows ?? [])])];
      const asks: NostrFilter[] = [];
      // Relays cap how many authors one filter may name.
      for (let i = 0; i < trusted.length && i < 2000; i += 500) {
        asks.push({ kinds: [APP_RECOMMENDATION], '#d': [String(kind)], authors: trusted.slice(i, i + 500), limit: 200 });
      }
      const [advice, announced] = await Promise.all([
        asks.length ? queryRelays(nostr, relays, asks, signal) : [],
        queryRelays(nostr, relays, [{ kinds: [APP_HANDLER], '#k': [String(kind)], limit: 60 }], signal),
      ]);
      const counts = countRecommendations(advice, kind, new Set(trusted));
      const known = new Set(announced.map(handlerAddress));
      const missing = [...counts.keys()].flatMap((address) => known.has(address) ? [] : parseHandlerAddress(address) ?? []).slice(0, 30);
      const more = missing.length
        ? await queryRelays(nostr, relays, [{ kinds: [APP_HANDLER], authors: [...new Set(missing.map((item) => item.pubkey))], '#d': [...new Set(missing.map((item) => item.identifier))], limit: 60 }], signal)
        : [];
      const latest = new Map<string, NostrEvent>();
      for (const event of [...announced, ...more]) {
        const address = handlerAddress(event);
        const before = latest.get(address);
        if (!before || before.created_at < event.created_at) latest.set(address, event);
      }
      // One line per site: the most recommended announcement stands for it.
      const apps = new Map<string, AppHandler>();
      for (const [address, event] of latest) {
        const app = parseHandler(event, kind, entity, counts.get(address) ?? 0);
        const same = app && apps.get(app.host);
        if (app && (!same || same.recommended < app.recommended)) apps.set(app.host, app);
      }
      return {
        apps: [...apps.values()].sort((a, b) => b.recommended - a.recommended || a.name.localeCompare(b.name)).slice(0, 12),
        mine: me ? recommendedApps(newestOf(advice, me)) : [],
      };
    },
  });
}

/** Recommend an app for a kind of event to followers, or stop. Read fresh first, so other apps' words are kept. */
export function useRecommendApp(kind: number | undefined) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const relays = useSocialRelays(true);
  const { mutateAsync: publish } = useNostrPublish();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ address, on }: { address: string; on: boolean }) => {
      if (!user || kind === undefined) throw new Error(t('You need to be logged in.'));
      const found = await queryRelays(nostr, relays, [{ kinds: [APP_RECOMMENDATION], authors: [user.pubkey], '#d': [String(kind)], limit: 5 }], AbortSignal.timeout(6000));
      const rest = (newestOf(found, user.pubkey)?.tags ?? [['d', String(kind)]]).filter(([name, value]) => !(name === 'a' && value === address));
      await publish({ kind: APP_RECOMMENDATION, content: '', tags: on ? [...rest, ['a', address, relays[0] ?? '', 'web']] : rest });
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['social', 'app-handlers', kind] }),
  });
}
