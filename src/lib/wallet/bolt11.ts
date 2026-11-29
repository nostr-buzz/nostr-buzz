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

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

/**
 * When a Lightning invoice expires (unix seconds), from its timestamp and expiry tag (BOLT 11,
 * 1 hour when the tag is missing). Undefined when it can't be read.
 */
export function invoiceExpiresAt(invoice: string): number | undefined {
  const text = invoice.trim().toLowerCase().replace(/^lightning:/, '');
  const separator = text.lastIndexOf('1');
  if (separator < 0) return undefined;
  const words = Array.from(text.slice(separator + 1), (char) => BECH32.indexOf(char));
  // Data, then a 104-word signature and a 6-word checksum.
  if (words.some((word) => word < 0) || words.length < 7 + 104 + 6) return undefined;
  const data = words.slice(0, words.length - 104 - 6);
  const toInt = (part: number[]) => part.reduce((value, word) => value * 32 + word, 0);
  const timestamp = toInt(data.slice(0, 7));
  let expiry = 3600;
  for (let index = 7; index + 3 <= data.length; ) {
    const length = data[index + 1] * 32 + data[index + 2];
    if (data[index] === 6) expiry = toInt(data.slice(index + 3, index + 3 + length));
    index += 3 + length;
  }
  return timestamp + expiry;
}

/** The amount of a Lightning invoice in whole sats (rounded down), 0 when it has none. */
export function invoiceSats(invoice: string): number {
  return Math.floor(invoiceMsats(invoice) / 1000);
}
