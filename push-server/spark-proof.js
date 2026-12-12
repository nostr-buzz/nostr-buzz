// Proof that the caller holds a Spark wallet's key: the wallet signs a text naming the Nostr
// key and the wallet, so a Lightning address can only be pointed at a wallet by its owner.
import crypto from 'node:crypto';

// The fixed start of a secp256k1 public key in the form Node's crypto reads.
const SPKI = Buffer.from('3036301006072a8648ce3d020106052b8104000a032200', 'hex');

/** The text a wallet signs. The app builds the same one (src/lib/nip05.ts). */
export function linkText(domain, pubkey, spark) {
  return `${domain} Lightning address\nnostr:${pubkey}\nspark:${spark}`;
}

/** Whether `proof` (128 hex characters, r then s) is the wallet's signature of the text. */
export function provesSparkKey(domain, pubkey, spark, proof) {
  if (typeof proof !== 'string' || !/^[0-9a-f]{128}$/.test(proof)) return false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(spark, 'hex')]), format: 'der', type: 'spki' });
    return crypto.verify('sha256', Buffer.from(linkText(domain, pubkey, spark)), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(proof, 'hex'));
  } catch {
    return false;
  }
}
