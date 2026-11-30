import { createRequire } from 'node:module';
import { DefaultSparkSigner, type DerivedHDKey } from '@buildonspark/spark-sdk';
import { NSecSigner, type NostrEvent } from '@nostrify/nostrify';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hex } from '@scure/base';

import { SparkWallet } from './spark';
import { readHistoryInvoice } from './bolt11';
import type { SparkConnection } from './sparkConnections';
import { hostedBatchItems } from './sparkHostedBatch';
import { readSparkRequest } from './sparkNwcEvents';
import { paymentMetadataMessage } from './zapMessage';

export { serveHostedConnection } from './sparkHostedRelay';
export { openSparkHoldStore, runSparkHoldMethod } from './sparkHoldInvoices';

/** The supervisor verifies the app's signed request itself before using its independent HTTP identity. */
export async function authorizeHistoryRequest(grant: SparkConnection, signer: NSecSigner, event: NostrEvent,
  note?: { paymentHash: string; message: string }, index?: number) {
  const req = await readSparkRequest(grant, signer, event);
  if (!req) return;
  if (!note) return grant.allowHistory && (req.method === 'list_transactions' || req.method === 'lookup_invoice') ? req.until : undefined;
  if (grant.paymentMode !== 'automatic') return;
  const item = req.method === 'multi_pay_invoice' && index !== undefined ? hostedBatchItems(req.params)?.[index] : undefined;
  const params: unknown = item && !item.problem ? item.params : req.method === 'pay_invoice' && index === undefined ? req.params : undefined;
  if (!params || typeof params !== 'object' || !('invoice' in params) || typeof params.invoice !== 'string' || !('metadata' in params)) return;
  const invoice = readHistoryInvoice(params.invoice);
  if (!invoice || invoice.paymentHash !== note.paymentHash) return;
  const amount = invoice.msats || ('amount' in params && typeof params.amount === 'number' ? params.amount : 0);
  if (note.message && paymentMetadataMessage(params.metadata, amount, invoice.descriptionHash) === note.message) return req.until;
}

/** v1 enrollment payload. The frontend exports only m/8797555'/1' as a mainnet xprv. */
export interface HostedCredential { accountKey: string }

type HDKey = DerivedHDKey['hdKey'];
// The SDK signer consumes its own BIP32 implementation. The app also installs a different major.
const requireFromSdk = createRequire(import.meta.resolve('@buildonspark/spark-sdk'));
const { HDKey } = requireFromSdk('@scure/bip32') as { HDKey: { fromExtendedKey(value: string): HDKey } };
const HARDENED = 0x80000000;

function parseAccountKey(credential: HostedCredential): HDKey {
  const value = credential?.accountKey;
  if (typeof value === 'string' && value.length === 111 && value.startsWith('xprv')) {
    try {
      const account = HDKey.fromExtendedKey(value);
      if (account.depth === 2 && account.index === HARDENED + 1 && account.privateKey) return account;
      account.wipePrivateData();
    } catch {
      // Decoder errors may include input. Return a credential-free error below.
    }
  }
  throw new Error("Expected the mainnet Spark account xprv at m/8797555'/1'.");
}

function childKey(account: HDKey, index: number): DerivedHDKey {
  const hdKey = account.deriveChild(HARDENED + index);
  const { privateKey, publicKey } = hdKey;
  if (!privateKey || !publicKey) throw new Error('Could not derive a Spark signing key.');
  return { hdKey, privateKey, publicKey };
}

/** Compressed hex Spark identity for the public enrollment check, derived entirely locally. */
export function hostedIdentity(credential: HostedCredential): string {
  const account = parseAccountKey(credential);
  try {
    const identity = childKey(account, 0);
    identity.hdKey.wipePrivateData();
    return hex.encode(identity.publicKey);
  } finally {
    account.wipePrivateData();
  }
}

/** Opens the same mainnet account as the app. The host owns its lifetime and calls close(). */
export async function createHostedWallet(credential: HostedCredential): Promise<SparkWallet> {
  const account = parseAccountKey(credential);
  const signer = new DefaultSparkSigner({
    sparkKeysGenerator: {
      async deriveKeysFromSeed() {
        return {
          identityKey: childKey(account, 0),
          signingHDKey: childKey(account, 1),
          depositKey: childKey(account, 2),
          staticDepositHDKey: childKey(account, 3),
          HTLCPreimageHDKey: childKey(account, 4),
        };
      },
    },
  });
  try {
    // The injected generator uses only the supplied branch. The SDK requires a seed argument here.
    await signer.createSparkWalletFromSeed(new Uint8Array(32), 1);
  } finally {
    account.wipePrivateData();
  }
  return SparkWallet.connect(signer);
}

/** Accepts a connection's 32-byte service signing key as raw bytes or hexadecimal. */
export function createHostedSigner(privateKey: Uint8Array | string): NSecSigner {
  const key = typeof privateKey === 'string' && /^[0-9a-f]{64}$/i.test(privateKey)
    ? hex.decode(privateKey.toLowerCase())
    : privateKey;
  if (!(key instanceof Uint8Array) || !secp256k1.utils.isValidSecretKey(key)) {
    throw new Error('A valid 32-byte service signing key is required.');
  }
  return new NSecSigner(key);
}
