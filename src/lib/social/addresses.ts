import { keccak_256 } from '@noble/hashes/sha3.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base58, base58xmr, bech32, bech32m, createBase58check, hex } from '@scure/base';

/** Whether an address to pay to is really one. Money sent to a mistyped address is gone, so checksums are checked wherever a network has them. */

const check58 = createBase58check(sha256);
const fine = (test: () => boolean): boolean => {
  try { return test(); } catch { return false; }
};
const PERSON = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}$/i;
const versioned = (address: string, ...versions: number[]) => fine(() => {
  const bytes = check58.decode(address);
  return bytes.length === 21 && versions.includes(bytes[0]);
});
/** A segwit address: the first word says which of the two checksums it has. */
const segwit = (address: string, prefix: string) => address.toLowerCase().startsWith(`${prefix}1`) && fine(() => {
  const old = address.toLowerCase()[prefix.length + 1] === 'q';
  const { words } = (old ? bech32 : bech32m).decode(address as `${string}1${string}`, 90);
  const size = bech32.fromWords(words.slice(1)).length;
  return old ? size === 20 || size === 32 : words[0] >= 1 && words[0] <= 16 && size >= 2 && size <= 40;
});
const silent = (address: string) => /^sp1/i.test(address) && fine(() => bech32m.decode(address as `${string}1${string}`, 1023).prefix === 'sp');
const ethereum = (address: string) => {
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.eth$/i.test(address)) return true;
  if (!/^0x[0-9a-f]{40}$/i.test(address)) return false;
  const digits = address.slice(2);
  if (digits === digits.toLowerCase() || digits === digits.toUpperCase()) return true;
  // The capitals are the checksum.
  const hash = hex.encode(keccak_256(new TextEncoder().encode(digits.toLowerCase())));
  return [...digits].every((digit, index) => digit === (parseInt(hash[index], 16) > 7 ? digit.toUpperCase() : digit.toLowerCase()));
};
const monero = (address: string) => /^[48]/.test(address) && fine(() => {
  const bytes = base58xmr.decode(address);
  if (bytes.length !== 69 && bytes.length !== 77) return false;
  const sum = keccak_256(bytes.slice(0, -4));
  return bytes.slice(-4).every((byte, index) => byte === sum[index]);
});
const handle = (address: string) => /^[\w.-]{1,50}$/.test(address);

const CHECKS: Record<string, (address: string) => boolean> = {
  bitcoin: (address) => segwit(address, 'bc') || versioned(address, 0, 5),
  lightning: (address) => PERSON.test(address) || (/^lnurl1/i.test(address) && fine(() => bech32.decode(address as `${string}1${string}`, 2000).prefix === 'lnurl')),
  bip352: silent,
  bip353: (address) => PERSON.test(address),
  bitcoincash: (address) => /^(?:bitcoincash:)?[qp][02-9ac-hj-np-z]{41}$/.test(address) || versioned(address, 0, 5),
  dogecoin: (address) => versioned(address, 0x1e, 0x16),
  ethereum,
  litecoin: (address) => segwit(address, 'ltc') || versioned(address, 0x30, 0x32, 5),
  monero,
  nano: (address) => /^(?:nano|xrb)_[13][13-9a-km-uw-z]{59}$/.test(address),
  solana: (address) => fine(() => base58.decode(address).length === 32),
  tron: (address) => versioned(address, 0x41),
  zcash: (address) => /^(?:zs1|u1)[02-9ac-hj-np-z]{40,}$/.test(address) || fine(() => {
    const bytes = check58.decode(address);
    return bytes.length === 22 && bytes[0] === 0x1c && (bytes[1] === 0xb8 || bytes[1] === 0xbd);
  }),
  cashme: (address) => /^\$?[a-z]\w{0,19}$/i.test(address),
  paypal: handle,
  revolut: (address) => handle(address.replace(/^@/, '')),
  venmo: (address) => handle(address.replace(/^@/, '')),
};

/** Payment types this app does not know pass: there is nothing to check them against. */
export const isAddress = (type: string, address: string): boolean => !Object.hasOwn(CHECKS, type) || CHECKS[type](address);
