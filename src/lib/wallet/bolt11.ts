import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { bech32, hex } from '@scure/base';

/** Millisats per unit of each BOLT 11 amount multiplier (none means whole bitcoin). */
const MSATS_PER_UNIT: Record<string, bigint> = {
  '': 100_000_000_000n,
  m: 100_000_000n,
  u: 100_000n,
  n: 100n,
};

function prefixMsats(prefix: string): number {
  const match = /^ln(?:bcrt|tbs|bc|tb|sb)(?:([1-9]\d*)([munp]?))?$/.exec(prefix);
  if (!match) throw new Error("This isn't a Lightning invoice.");
  const [, digits, unit] = match;
  if (!digits) return 0;
  if (digits.length > 17 || (unit === 'p' && !digits.endsWith('0'))) throw new Error('Invalid invoice amount.');
  const amount = BigInt(digits);
  const msats = Number(unit === 'p' ? amount / 10n : amount * MSATS_PER_UNIT[unit]);
  if (!Number.isSafeInteger(msats)) throw new Error('Invalid invoice amount.');
  return msats;
}

/** The amount in the human-readable prefix, or 0 for an amountless invoice. */
export function invoiceMsats(invoice: string): number {
  const text = invoice.trim().toLowerCase().replace(/^lightning:/, '');
  return prefixMsats(text.slice(0, text.lastIndexOf('1')));
}

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const SIGNATURE_WORDS = 104;
// BOLT 9 feature pairs used in BOLT11 invoices, including legacy payment secret and TLV onion flags.
const INVOICE_FEATURES = new Set([8, 14, 16, 24, 36, 48]);

function wordsToInt(words: number[]): number {
  return words.reduce((value, word) => value * 32 + word, 0);
}

function decodeFields(invoice: string) {
  const text = invoice.trim().replace(/^lightning:/i, '');
  const decoded = bech32.decodeUnsafe(text, false);
  if (!decoded) throw new Error('Invalid Lightning invoice encoding.');
  const { prefix, words } = decoded;
  const data = words.slice(0, -SIGNATURE_WORDS);
  if (data.length < 7) throw new Error('Incomplete Lightning invoice.');

  const fields = new Map<string, number[]>();
  for (let i = 7; i < data.length;) {
    const tag = CHARSET[data[i]];
    const length = data[i + 1] * 32 + data[i + 2];
    i += 3;
    if (i > data.length || i + length > data.length) throw new Error('Truncated invoice field.');
    if ('psdhxn9'.includes(tag)) {
      if (fields.has(tag)) throw new Error('Duplicate invoice field.');
      fields.set(tag, data.slice(i, i + length));
    } else if (tag === 'f' && length > 1 && data[i] === 31 && !fields.has('f')) {
      // Spark encodes its invoice as UTF-8 after fallback version 31. BOLT11 permits multiple fallbacks.
      fields.set(tag, data.slice(i + 1, i + length));
    }
    i += length;
  }
  const createdAt = wordsToInt(data.slice(0, 7));
  const expiry = fields.get('x');
  const expiresAt = createdAt + (expiry ? wordsToInt(expiry) : 3600);
  if (!Number.isSafeInteger(expiresAt)) throw new Error('Invalid invoice expiry.');
  return { invoice: text.toLowerCase(), prefix, words, data, fields, createdAt, expiresAt };
}

/** When a checksummed Lightning invoice expires, in Unix seconds. */
export function invoiceExpiresAt(invoice: string): number | undefined {
  try {
    return decodeFields(invoice).expiresAt;
  } catch {
    return undefined;
  }
}

function hashField(words: number[] | undefined): string {
  if (words?.length !== 52) throw new Error('Missing or invalid 32-byte invoice field.');
  return hex.encode(bech32.fromWords(words));
}

/** Exact payment hash of a checksummed BOLT11, including test networks and pre-payment-secret invoices. */
export function invoicePaymentHash(invoice: string): string | undefined {
  try {
    const { fields, prefix } = decodeFields(invoice);
    prefixMsats(prefix);
    return hashField(fields.get('p'));
  } catch {
    return undefined;
  }
}

/** The BOLT11 h field commits to the exact UTF-8 description supplied by the payer. */
export function invoiceCommitsToDescription(invoice: string, description: string): boolean {
  try {
    const { fields } = decodeFields(invoice);
    if (fields.has('d')) return false;
    return hashField(fields.get('h')) === hex.encode(sha256(new TextEncoder().encode(description)));
  } catch {
    return false;
  }
}

function checkRequiredFeatures(words: number[]): void {
  for (let bit = 0; bit < words.length * 5; bit += 2) {
    const word = words[words.length - 1 - Math.floor(bit / 5)];
    if ((word & (1 << (bit % 5))) && !INVOICE_FEATURES.has(bit)) {
      throw new Error('Unknown required Lightning invoice feature.');
    }
  }
}

/** A BOLT11 settlement proof is the 32-byte preimage of the hash in the signed invoice. */
export function verifiedPreimage(value: unknown, paymentHash: string): string | undefined {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/i.test(value)) return undefined;
  const preimage = value.toLowerCase();
  return hex.encode(sha256(hex.decode(preimage))) === paymentHash ? preimage : undefined;
}

function mainnetTerms({ invoice, prefix, fields, createdAt, expiresAt }: ReturnType<typeof decodeFields>) {
  if (!/^lnbc(?:\d|$)/.test(prefix)) throw new Error('A Bitcoin mainnet Lightning invoice is required.');
  const msats = prefixMsats(prefix);
  const paymentHash = hashField(fields.get('p'));
  const d = fields.get('d');
  const h = fields.get('h');
  const description = d ? new TextDecoder('utf-8', { fatal: true }).decode(bech32.fromWords(d)) : undefined;
  const descriptionHash = h ? hashField(h) : undefined;
  return { invoice, msats, paymentHash, description, descriptionHash, createdAt, expiresAt };
}

/** Read a checksummed invoice from authenticated wallet history, including invoices predating payment secrets. */
export function readHistoryInvoice(encoded: string) {
  try {
    const decoded = decodeFields(encoded);
    const fallback = decoded.fields.get('f');
    const bytes = fallback && bech32.fromWordsUnsafe(fallback);
    return { ...mainnetTerms(decoded), sparkInvoice: bytes ? new TextDecoder().decode(bytes) : undefined };
  } catch {
    return undefined;
  }
}

/** Read the signed terms before asking the user to approve a mainnet Lightning payment. */
export function decodeMainnetInvoice(encoded: string) {
  const decoded = decodeFields(encoded);
  const { prefix, words, data, fields } = decoded;
  const terms = mainnetTerms(decoded);
  hashField(fields.get('s'));
  checkRequiredFeatures(fields.get('9') ?? []);
  if (fields.has('d') === fields.has('h')) throw new Error('An invoice must have a description or a description hash.');

  // The signature covers the HRP and all signed bits, zero-padded to the next byte.
  const padded = data.concat(Array<number>((8 - data.length % 8) % 8).fill(0));
  const payload = bech32.fromWords(padded).subarray(0, Math.ceil(data.length * 5 / 8));
  const digest = sha256(concatBytes(new TextEncoder().encode(prefix), payload));
  const sig = bech32.fromWords(words.slice(-SIGNATURE_WORDS));
  const signature = secp256k1.Signature.fromBytes(sig.subarray(0, 64)).addRecoveryBit(sig[64]);
  const signer = signature.recoverPublicKey(digest).toBytes(true);
  const payee = fields.get('n');
  if (payee && (payee.length !== 53 || signature.hasHighS() || hex.encode(bech32.fromWords(payee)) !== hex.encode(signer))) {
    throw new Error('Invalid invoice payee signature.');
  }

  return terms;
}

/** The amount of a Lightning invoice in whole sats (rounded down), 0 when it has none. */
export function invoiceSats(invoice: string): number {
  return Math.floor(invoiceMsats(invoice) / 1000);
}
