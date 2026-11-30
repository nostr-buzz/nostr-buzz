import type { DatabaseSync } from 'node:sqlite';
import type { SparkWallet as SdkWallet } from '@buildonspark/spark-sdk';
import { PreimageRequestStatus } from '@buildonspark/spark-sdk/proto/spark';
import type { LightningReceiveRequest } from '@buildonspark/spark-sdk/types';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { decodeMainnetInvoice } from './bolt11';
import { NwcMethodError } from './sparkNwcMethods';
import type { SparkHoldBackend, SparkHoldTerms, WalletBackend } from './types';

const hex32 = /^[0-9a-f]{64}$/i;
type HoldSdk = Pick<SdkWallet, 'createLightningHodlInvoice' | 'getLightningReceiveRequest' | 'getIdentityPublicKey' | 'queryHTLC' | 'claimHTLC'>;

/** A receive-request status alone does not establish that this wallet has a claimable HTLC. */
export async function sparkHoldAccepted(wallet: Pick<HoldSdk, 'getIdentityPublicKey' | 'queryHTLC'>, request: LightningReceiveRequest) {
  // A hash can also occur in unrelated Spark HTLCs. Bind preimage release to the
  // transfer that the SSP has attached to this exact Lightning receive request.
  const transferId = request.transfer?.sparkId;
  if (!transferId) return false;
  const paymentHash = request.invoice.paymentHash.toLowerCase();
  const identity = (await wallet.getIdentityPublicKey()).toLowerCase();
  if (request.receiverIdentityPublicKey && request.receiverIdentityPublicKey.toLowerCase() !== identity) return false;
  const page = await wallet.queryHTLC({ paymentHashes: [paymentHash], limit: 2 });
  if (page.preimageRequests.length !== 1 || page.offset !== -1) return false;
  const [swap] = page.preimageRequests;
  return swap.status === PreimageRequestStatus.PREIMAGE_REQUEST_STATUS_WAITING_FOR_PREIMAGE &&
    hex.encode(swap.paymentHash) === paymentHash && hex.encode(swap.receiverIdentityPubkey) === identity &&
    swap.transfer?.id === transferId;
}

export function sparkHoldBackend(sdk: HoldSdk): SparkHoldBackend {
  return {
    identity: () => sdk.getIdentityPublicKey(),
    async create({ sats, paymentHash, expirySeconds, description, descriptionHash }) {
      const request = await sdk.createLightningHodlInvoice({
        amountSats: sats, paymentHash, expirySeconds, memo: description, descriptionHash,
        includeSparkAddress: false, includeSparkInvoice: false,
      });
      return { requestId: request.id, invoice: request.invoice.encodedInvoice };
    },
    async inspect(id, hash) {
      const request = await sdk.getLightningReceiveRequest(id);
      if (request?.id !== id || request.invoice.paymentHash.toLowerCase() !== hash || request.network !== 'MAINNET') {
        throw new Error('Spark could not confirm the original hold invoice.');
      }
      if (request.status === 'TRANSFER_COMPLETED') return 'settled';
      if (request.status.endsWith('_FAILED')) return 'failed';
      if (request.status === 'PAYMENT_PREIMAGE_RECOVERED' || request.status === 'LIGHTNING_PAYMENT_RECEIVED') return 'settling';
      return await sparkHoldAccepted(sdk, request) ? 'accepted' : 'pending';
    },
    async claim(preimage) {
      // SDK errors can carry the supplied input. Never propagate them to a client or logger.
      try { await sdk.claimHTLC(preimage); }
      catch { throw new Error('Spark could not confirm the hold claim.'); }
    },
  };
}

export type SparkHoldStore = ReturnType<typeof openSparkHoldStore>;

/** Keep these bindings beyond the NWC event replay window. Never store the preimage. */
export function openSparkHoldStore(db: DatabaseSync, walletIdentity: string, grantId: string) {
  if (!/^(02|03)[0-9a-f]{64}$/.test(walletIdentity) || !/^[0-9a-f]{64}$/.test(grantId)) {
    throw new Error('A wallet identity and grant ID are required.');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS spark_hold_invoices (
    wallet TEXT NOT NULL, payment_hash TEXT NOT NULL, grant_id TEXT NOT NULL, terms TEXT NOT NULL,
    request_id TEXT, invoice TEXT, PRIMARY KEY (wallet, payment_hash)
  )`);
  const find = db.prepare('SELECT terms, request_id, invoice FROM spark_hold_invoices WHERE wallet=? AND payment_hash=? AND grant_id=?');
  const reserve = db.prepare('INSERT INTO spark_hold_invoices(wallet,payment_hash,grant_id,terms) VALUES(?,?,?,?) ON CONFLICT(wallet,payment_hash) DO NOTHING');
  const complete = db.prepare('UPDATE spark_hold_invoices SET request_id=?, invoice=? WHERE wallet=? AND payment_hash=? AND grant_id=? AND request_id IS NULL');
  const owned = (hash: string) => find.get(walletIdentity, hash, grantId);
  return {
    walletIdentity, grantId,
    requestId(hash: string) {
      const id = owned(hash)?.request_id;
      return typeof id === 'string' ? id : undefined;
    },
    existing(terms: SparkHoldTerms) {
      const row = owned(terms.paymentHash);
      if (!row) return;
      if (row.terms !== JSON.stringify(terms) || typeof row.invoice !== 'string' || !row.request_id) {
        throw new NwcMethodError('OTHER', 'This hold hash is already reserved. Check the original request.');
      }
      return row.invoice;
    },
    reserve(terms: SparkHoldTerms) {
      if (!reserve.run(walletIdentity, terms.paymentHash, grantId, JSON.stringify(terms)).changes) {
        throw new NwcMethodError('OTHER', 'This hold hash is already reserved.');
      }
    },
    complete(hash: string, requestId: string, invoice: string) {
      if (!requestId || !complete.run(requestId, invoice, walletIdentity, hash, grantId).changes) throw new Error('Missing hold reservation.');
    },
  };
}

function readTerms(params: Record<string, unknown>): SparkHoldTerms {
  const { payment_hash: hash, amount, description, description_hash: descriptionHash, expiry = 3600 } = params;
  if (params.min_cltv_expiry_delta !== undefined) throw new NwcMethodError('NOT_IMPLEMENTED', 'Spark does not support setting the final CLTV delta.');
  if (typeof hash !== 'string' || !hex32.test(hash) || typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0 || amount % 1000 !== 0) {
    throw new NwcMethodError('OTHER', 'Supply a 32-byte payment hash and a positive whole-satoshi amount in millisatoshis.');
  }
  if (typeof expiry !== 'number' || !Number.isSafeInteger(expiry) || expiry < 1 ||
      (description !== undefined && (typeof description !== 'string' || new TextEncoder().encode(description).length > 639)) ||
      (descriptionHash !== undefined && (description !== undefined || typeof descriptionHash !== 'string' || !hex32.test(descriptionHash)))) {
    throw new NwcMethodError('OTHER', 'Invalid hold invoice description or expiry.');
  }
  return { sats: amount / 1000, paymentHash: hash.toLowerCase(), expirySeconds: expiry, description, descriptionHash: descriptionHash?.toLowerCase() };
}

function makeResult(encoded: string, terms: SparkHoldTerms) {
  const invoice = decodeMainnetInvoice(encoded);
  if (invoice.paymentHash !== terms.paymentHash || invoice.msats !== terms.sats * 1000 ||
      invoice.expiresAt - invoice.createdAt !== terms.expirySeconds ||
      (terms.description !== undefined && invoice.description !== terms.description) ||
      (terms.descriptionHash !== undefined && invoice.descriptionHash !== terms.descriptionHash)) {
    throw new Error('Spark hold invoice differs from the request.');
  }
  if (invoice.expiresAt <= Date.now() / 1000) throw new NwcMethodError('OTHER', 'This hold invoice has expired.');
  return { type: 'incoming', state: 'pending', invoice: invoice.invoice, payment_hash: invoice.paymentHash,
    amount: invoice.msats, fees_paid: 0, created_at: invoice.createdAt, expires_at: invoice.expiresAt,
    description: invoice.description, description_hash: invoice.descriptionHash, metadata: {} };
}

/** Partial NWC-03 support. Dispatch only for a grant explicitly admitted to the make/settle subset. */
export async function runSparkHoldMethod(wallet: WalletBackend, method: string, params: Record<string, unknown>,
  store: SparkHoldStore, checkActive: () => void): Promise<Record<string, unknown>> {
  if (method !== 'make_hold_invoice' && method !== 'settle_hold_invoice') {
    throw new NwcMethodError('NOT_IMPLEMENTED', 'This Spark provider does not support that hold operation.');
  }
  checkActive();
  const holds = wallet.holdInvoices;
  if (wallet.kind !== 'spark' || !holds || !store) throw new NwcMethodError('RESTRICTED', 'Grant-scoped hold storage is required.');
  try {
    if (await holds.identity() !== store.walletIdentity) throw new NwcMethodError('RESTRICTED', 'The hold store belongs to another wallet.');
    checkActive();
    if (method === 'make_hold_invoice') {
      const terms = readTerms(params);
      const previous = store.existing(terms);
      if (previous) return makeResult(previous, terms);
      if (!wallet.listLightningTransactions) throw new Error('Spark history is unavailable.');
      const matches = await wallet.listLightningTransactions({ paymentHash: terms.paymentHash, from: 0, until: Math.floor(Date.now() / 1000),
        limit: 1, offset: 0, unpaid: true, unpaidOutgoing: true });
      if (matches.length) throw new NwcMethodError('OTHER', 'This payment hash already belongs to an invoice.');
      checkActive();
      store.reserve(terms);
      const created = await holds.create(terms);
      const result = makeResult(created.invoice, terms);
      store.complete(terms.paymentHash, created.requestId, result.invoice);
      return result;
    }
    const preimage = params.preimage;
    if (typeof preimage !== 'string' || !hex32.test(preimage)) throw new NwcMethodError('OTHER', 'A 32-byte hexadecimal preimage is required.');
    const bytes = hex.decode(preimage.toLowerCase());
    const hash = hex.encode(sha256(bytes));
    bytes.fill(0);
    const id = store.requestId(hash);
    if (!id) throw new NwcMethodError('NOT_FOUND', 'No hold invoice for this connection.');
    const state = await holds.inspect(id, hash);
    if (state === 'settled') return {};
    if (state === 'accepted') {
      checkActive();
      // A dropped response can follow a successful reveal. Confirm against the
      // original SSP receive request before answering or attempting another claim.
      await holds.claim(preimage.toLowerCase()).catch(() => undefined);
    } else if (state !== 'settling') {
      throw new NwcMethodError('OTHER', 'No accepted HTLC is ready to settle.');
    }
    for (let attempt = 0; attempt < 8; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 500));
      checkActive();
      const confirmation = await holds.inspect(id, hash);
      if (confirmation === 'settled') return {};
      if (confirmation === 'failed') throw new NwcMethodError('OTHER', 'Spark reported that the receive request failed.');
    }
    throw new NwcMethodError('INTERNAL', 'Settlement is unconfirmed. Retry with the same preimage.');
  } catch (error) {
    if (error instanceof NwcMethodError) throw error;
    throw new NwcMethodError('INTERNAL', 'Spark could not confirm the hold operation.');
  }
}
