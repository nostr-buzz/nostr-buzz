import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { type MiniApp, MINI_APP_RELAYS, parseWidget, WIDGET_KIND } from '@/lib/miniapps';
import { queryRelays } from '@/lib/social/queryRelays';

/** Mini apps published on Nostr (Smart Widgets that open a page), newest first, one per page. */
export function useMiniApps(enabled = true) {
  const { nostr } = useNostr();
  return useQuery({
    queryKey: ['mini-apps'],
    queryFn: async ({ signal }): Promise<MiniApp[]> => {
      const events = await queryRelays(nostr, MINI_APP_RELAYS, [{ kinds: [WIDGET_KIND], '#l': ['action', 'tool'], limit: 150 }], signal);
      const apps = new Map<string, MiniApp>();
      for (const event of events.sort((a, b) => b.created_at - a.created_at)) {
        const app = parseWidget(event);
        if (app && !apps.has(app.url)) apps.set(app.url, app);
      }
      return [...apps.values()];
    },
    enabled,
    staleTime: 10 * 60_000,
  });
}
