import type { BrowserContext, WebSocketRoute } from '@playwright/test';
import { matchFilters, type Filter, type NostrEvent, verifyEvent } from 'nostr-tools';

const replaceable = (kind: number) => kind === 0 || kind === 3 || (kind >= 10_000 && kind < 20_000);
const addressable = (kind: number) => kind >= 30_000 && kind < 40_000;
const ephemeral = (kind: number) => kind >= 20_000 && kind < 30_000;

/**
 * Every relay the app connects to, as one relay in memory: nothing leaves the computer, and
 * people in different browser contexts see each other's events.
 */
export class Relay {
  readonly events: NostrEvent[] = [];
  private readonly open = new Map<WebSocketRoute, Map<string, Filter[]>>();

  async serve(context: BrowserContext): Promise<void> {
    await context.routeWebSocket(/^wss:/, (socket) => {
      const subscriptions = new Map<string, Filter[]>();
      this.open.set(socket, subscriptions);
      socket.onClose(() => void this.open.delete(socket));
      socket.onMessage((raw) => {
        const [type, ...rest] = JSON.parse(String(raw)) as [string, ...unknown[]];
        const say = (...message: unknown[]) => socket.send(JSON.stringify(message));
        if (type === 'EVENT') {
          const event = rest[0] as NostrEvent;
          const valid = verifyEvent(event);
          say('OK', event.id, valid, valid ? '' : 'invalid: bad signature');
          if (valid) this.publish(event);
        } else if (type === 'REQ') {
          const [id, ...filters] = rest as [string, ...Filter[]];
          subscriptions.set(id, filters);
          for (const event of this.query(filters)) say('EVENT', id, event);
          say('EOSE', id);
        } else if (type === 'COUNT') {
          const [id, ...filters] = rest as [string, ...Filter[]];
          say('COUNT', id, { count: this.query(filters).length });
        } else if (type === 'CLOSE') subscriptions.delete(rest[0] as string);
      });
    });
    // No other site is asked for anything: a test must not depend on one, or reach one.
    await context.route((url) => url.hostname !== '127.0.0.1' && /^https?:$/.test(url.protocol), (route) => route.abort());
  }

  publish(event: NostrEvent): void {
    if (this.events.some((known) => known.id === event.id)) return;
    if (!ephemeral(event.kind)) {
      const d = (other: NostrEvent) => other.tags.find(([name]) => name === 'd')?.[1];
      const same = this.events.findIndex((known) => known.kind === event.kind && known.pubkey === event.pubkey
        && (replaceable(event.kind) || (addressable(event.kind) && d(known) === d(event))));
      if (same >= 0) {
        if (this.events[same].created_at > event.created_at) return;
        this.events.splice(same, 1);
      }
      this.events.push(event);
    }
    for (const [socket, subscriptions] of this.open) {
      for (const [id, filters] of subscriptions) {
        if (matchFilters(filters, event)) socket.send(JSON.stringify(['EVENT', id, event]));
      }
    }
  }

  private query(filters: Filter[]): NostrEvent[] {
    const newest = [...this.events].sort((a, b) => b.created_at - a.created_at);
    const found = new Set<NostrEvent>();
    for (const filter of filters) {
      if (filter.search) continue;
      for (const event of newest.filter((item) => matchFilters([filter], item)).slice(0, filter.limit ?? 500)) found.add(event);
    }
    return [...found].sort((a, b) => b.created_at - a.created_at);
  }
}
