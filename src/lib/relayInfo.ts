import { sanitizeUrl } from '@/lib/sanitize';

/** What a relay says about itself (NIP-11). */
export interface RelayInfo {
  name?: string;
  description?: string;
  icon?: string;
  banner?: string;
  /** Who runs it. */
  pubkey?: string;
  /** The relay's own key. */
  self?: string;
  contact?: string;
  nips: number[];
  software?: string;
  softwareUrl?: string;
  version?: string;
  authRequired: boolean;
  paymentRequired: boolean;
  restrictedWrites: boolean;
  paymentsUrl?: string;
  policyUrl?: string;
  termsUrl?: string;
  privacyUrl?: string;
  /** Joining costs this much, as the relay writes it. */
  admission?: string;
}

/** A relay's document is small; anything bigger is not one. */
const MAX_BYTES = 256 * 1024;
const HEX64 = /^[0-9a-f]{64}$/;

const text = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return;
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, max) || undefined;
};
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const link = (value: unknown) => sanitizeUrl(typeof value === 'string' ? value : undefined);
const key = (value: unknown) => typeof value === 'string' && HEX64.test(value) ? value : undefined;

function admission(value: unknown): string | undefined {
  const fee = record(Array.isArray(value) ? value[0] : undefined);
  const amount = Number(fee.amount);
  if (!Number.isFinite(amount) || amount <= 0) return;
  const unit = text(fee.unit, 12) ?? '';
  return unit === 'msats' ? `${Math.ceil(amount / 1000)} sats` : `${amount} ${unit}`.trim();
}

export function parseRelayInfo(value: unknown): RelayInfo | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const info = record(value);
  const limits = record(info.limitation);
  const nips = Array.isArray(info.supported_nips) ? info.supported_nips.filter((nip): nip is number => Number.isInteger(nip) && nip > 0 && nip < 1000) : [];
  const software = text(info.software, 200);
  const softwareUrl = link(software?.replace(/^git\+/, ''));
  return {
    name: text(info.name, 80),
    description: text(info.description, 1000),
    icon: link(info.icon),
    banner: link(info.banner),
    pubkey: key(info.pubkey),
    self: key(info.self),
    contact: text(info.contact, 200),
    nips: [...new Set(nips)].sort((a, b) => a - b).slice(0, 100),
    software: softwareUrl ? softwareUrl.replace(/\/$/, '').split('/').pop()?.replace(/\.git$/, '') : software,
    softwareUrl,
    version: text(info.version, 60),
    authRequired: limits.auth_required === true,
    paymentRequired: limits.payment_required === true,
    restrictedWrites: limits.restricted_writes === true,
    paymentsUrl: link(info.payments_url),
    policyUrl: link(info.posting_policy),
    termsUrl: link(info.terms_of_service),
    privacyUrl: link(info.privacy_policy),
    admission: admission(record(info.fees).admission),
  };
}

/** Asks a relay for its document. Throws when it gives none. */
export async function fetchRelayInfo(relay: string, signal: AbortSignal): Promise<RelayInfo> {
  const response = await fetch(relay.replace(/^ws(s?):/, 'http$1:'), {
    headers: { Accept: 'application/nostr+json' },
    credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > MAX_BYTES) throw new Error('Too large');
  const info = parseRelayInfo(JSON.parse(body));
  if (!info) throw new Error('No document');
  return info;
}

/** One request per relay for everything that reads its document. */
export const relayInfoQuery = (relay: string) => ({
  queryKey: ['relay-info', relay],
  staleTime: 24 * 60 * 60_000,
  retry: false,
  queryFn: ({ signal }: { signal: AbortSignal }) => fetchRelayInfo(relay, signal),
});
