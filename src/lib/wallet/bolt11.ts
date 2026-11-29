/** Millisats per unit of each BOLT 11 amount multiplier (none means whole bitcoin). */
const MSATS_PER_UNIT: Record<string, bigint> = {
  '': 100_000_000_000n,
  m: 100_000_000n,
  u: 100_000n,
  n: 100n,
};

/**
 * The amount of a Lightning invoice in millisats, 0 when it has none. Reads the human-readable
 * part (ln + network + amount + multiplier) for every network: lnbc, lntb, lntbs, lnbcrt.
 */
export function invoiceMsats(invoice: string): number {
  const text = invoice.trim().toLowerCase().replace(/^lightning:/, '');
  const hrp = text.slice(0, text.lastIndexOf('1'));
  const match = /^ln(?:bcrt|tbs|bc|tb|sb)(\d+)?([munp])?$/.exec(hrp);
  if (!match) throw new Error("This isn't a Lightning invoice.");
  const [, digits, unit = ''] = match;
  if (!digits) return 0;
  const amount = BigInt(digits);
  // Pico-bitcoin is a tenth of a millisat.
  const msats = unit === 'p' ? amount / 10n : amount * MSATS_PER_UNIT[unit];
  return Number(msats);
}

/** The amount of a Lightning invoice in whole sats (rounded down), 0 when it has none. */
export function invoiceSats(invoice: string): number {
  return Math.floor(invoiceMsats(invoice) / 1000);
}
