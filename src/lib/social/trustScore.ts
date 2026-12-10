import type { NostrEvent } from '@nostrify/nostrify';

import { normalizeSecureRelayUrl } from '@/lib/sanitize';

/** NIP-85: a provider's assertion about one user. */
export const TRUST_ASSERTION_KIND = 30382;
/** NIP-85: the list of providers a user trusts. */
export const TRUST_PROVIDERS_KIND = 10040;

export interface TrustProvider {
  /** The provider's service key, which signs its assertions. */
  pubkey: string;
  /** Where its assertions are published. */
  relay: string;
  /** True when it comes from the user's own kind 10040 list. */
  own: boolean;
}

/** NosFabrica's Brainstorm assistant: ranks from its own point of view, used when the user names no provider. */
export const DEFAULT_TRUST_PROVIDER: TrustProvider = {
  pubkey: '78ed0837eba0ba244384195ce41d2a21575476a8e99e43f02d6e9729860e29e6',
  relay: 'wss://nip85.brainstorm.world/',
  own: false,
};

export interface TrustScore {
  /** 0 to 100. */
  rank: number;
  followers?: number;
  reporters?: number;
  muters?: number;
  /** Follow distance from the provider's point of view. */
  hops?: number;
}

const HEX_KEY = /^[0-9a-f]{64}$/;

/** The first provider the user lists for user ranks (`30382:rank`), when its key and relay are valid. */
export function parseProviderList(event: NostrEvent | undefined): TrustProvider | undefined {
  if (!event || event.kind !== TRUST_PROVIDERS_KIND) return undefined;
  for (const [name, pubkey, relay] of event.tags) {
    if (name !== `${TRUST_ASSERTION_KIND}:rank` || !pubkey || !HEX_KEY.test(pubkey)) continue;
    const url = relay ? normalizeSecureRelayUrl(relay) : undefined;
    if (url) return { pubkey, relay: url, own: true };
  }
  return undefined;
}

function count(value: string | undefined): number | undefined {
  if (!value || !/^\d{1,9}$/.test(value)) return undefined;
  return Number(value);
}

/** A provider's rank for one user, or undefined when the event isn't a valid assertion by that provider. */
export function parseAssertion(event: NostrEvent, provider: string): { subject: string; score: TrustScore } | undefined {
  if (event.kind !== TRUST_ASSERTION_KIND || event.pubkey !== provider) return undefined;
  const tag = (name: string) => event.tags.find(([n]) => n === name)?.[1];
  const subject = tag('d');
  const rank = count(tag('rank'));
  if (!subject || !HEX_KEY.test(subject) || rank === undefined || rank > 100) return undefined;
  return {
    subject,
    score: { rank, followers: count(tag('followers')), reporters: count(tag('reporters')), muters: count(tag('muters')), hops: count(tag('hops')) },
  };
}

type Query = (pubkeys: string[]) => Promise<NostrEvent[]>;

const BATCH_DELAY = 50;
const BATCH_SIZE = 100;

/**
 * Collects the pubkeys asked for within a moment and asks the provider's relay once per 100,
 * so a list of people costs one request instead of one each.
 */
export class TrustBatcher {
  private waiting = new Map<string, Array<(score: TrustScore | null) => void>>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private provider: string, private query: Query) {}

  load(pubkey: string): Promise<TrustScore | null> {
    return new Promise((resolve) => {
      const list = this.waiting.get(pubkey);
      if (list) list.push(resolve);
      else this.waiting.set(pubkey, [resolve]);
      this.timer ??= setTimeout(() => this.flush(), BATCH_DELAY);
    });
  }

  private flush(): void {
    this.timer = undefined;
    const batch = this.waiting;
    this.waiting = new Map();
    const keys = [...batch.keys()];
    for (let i = 0; i < keys.length; i += BATCH_SIZE) {
      const chunk = keys.slice(i, i + BATCH_SIZE);
      this.query(chunk)
        .catch(() => [] as NostrEvent[])
        .then((events) => {
          const found = new Map<string, { score: TrustScore; at: number }>();
          for (const event of events) {
            const parsed = parseAssertion(event, this.provider);
            if (!parsed) continue;
            const known = found.get(parsed.subject);
            if (!known || event.created_at > known.at) found.set(parsed.subject, { score: parsed.score, at: event.created_at });
          }
          for (const key of chunk) {
            for (const resolve of batch.get(key) ?? []) resolve(found.get(key)?.score ?? null);
          }
        });
    }
  }
}
