import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { decode } from 'light-bolt11-decoder';
import { bech32 } from '@scure/base';
import { InvoiceStatus } from '@buildonspark/spark-sdk/proto/spark';
import { decodeSparkAddress, SparkWallet } from '@buildonspark/spark-sdk';

let walletPromise;

async function handle(method, params, mnemonic) {
  walletPromise ??= SparkWallet.initialize({ mnemonicOrSeed: mnemonic, options: { network: 'MAINNET' } }).catch((error) => {
    walletPromise = undefined;
    throw error;
  });
  const { wallet } = await walletPromise;
  if (method === 'invoice' || method === 'trackedInvoice') {
    const request = await wallet.createLightningInvoice({ ...params, includeSparkInvoice: true });
    // The SDK checks that the returned BOLT11 embeds precisely the Spark invoice it created.
    const { id, invoice: { encodedInvoice: invoice, paymentHash } } = request;
    const { sections } = decode(invoice);
    const routes = sections.filter(field => field.name === 'fallback_address');
    const field = routes.length === 1 && routes[0].value?.words;
    const words = typeof field === 'string' && bech32.decodeUnsafe(field, false)?.words;
    if (!words || words[0] !== 31) throw new Error('Missing embedded Spark invoice.');
    const sparkInvoice = Buffer.from(bech32.fromWords(words.slice(1))).toString('utf8');
    const decoded = decodeSparkAddress(sparkInvoice, 'MAINNET');
    const payment = decoded.sparkInvoiceFields?.paymentType;
    if (decoded.identityPublicKey !== params.receiverIdentityPubkey || payment?.type !== 'sats' || payment.amount !== params.amountSats) {
      throw new Error('Unexpected Spark invoice recipient or amount.');
    }
    const terms = sections.filter(field => field.name === 'description_hash' || field.name === 'description');
    const hashes = sections.filter(field => field.name === 'payment_hash');
    if (!id || !/^[a-f0-9]{64}$/.test(paymentHash) || hashes.length !== 1 || hashes[0].value !== paymentHash ||
        terms.length !== 1 || terms[0].name !== 'description_hash' || terms[0].value !== params.descriptionHash ||
        (request.receiverIdentityPublicKey && request.receiverIdentityPublicKey.toLowerCase() !== params.receiverIdentityPubkey)) {
      throw new Error('Unexpected invoice terms.');
    }
    return { id, invoice, paymentHash, sparkInvoice };
  }
  if (method === 'status') return readSparkSettlement(wallet, params);
  throw new Error('Unknown Spark invoice operation.');
}

export async function readSparkSettlement(wallet, { id, hash, spark, fallback }) {
  const request = await wallet.getLightningReceiveRequest(id).catch(() => undefined);
  if (request && (request.id !== id || request.invoice.paymentHash !== hash ||
      (request.receiverIdentityPublicKey && request.receiverIdentityPublicKey.toLowerCase() !== spark))) return;
  if (['TRANSFER_COMPLETED', 'LIGHTNING_PAYMENT_RECEIVED'].includes(request?.status)) {
    const preimage = request.paymentPreimage;
    const verified = /^[a-f0-9]{64}$/i.test(preimage ?? '') &&
      createHash('sha256').update(Buffer.from(preimage, 'hex')).digest('hex') === hash;
    return { settled: true, transferId: request.transfer?.sparkId, preimage: verified ? preimage : undefined };
  }
  if (fallback) {
    const { invoiceStatuses } = await wallet.querySparkInvoices([fallback]);
    const match = invoiceStatuses.find(entry => entry.invoice === fallback);
    if (!match) return;
    if (match.status === InvoiceStatus.FINALIZED) {
      const leg = match.transferType;
      if (leg?.$case !== 'satsTransfer' || leg.satsTransfer.transferId.length !== 16) return;
      const transferId = Buffer.from(leg.satsTransfer.transferId).toString('hex')
        .replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
      return { settled: true, transferId };
    }
    // A direct Spark transfer can still finalize after Lightning invoice expiry.
    if (match.status !== InvoiceStatus.NOT_FOUND && match.status !== InvoiceStatus.RETURNED) return;
  }
  return { unpaid: request?.status === 'INVOICE_CREATED' || request?.status === 'TRANSFER_FAILED' };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  // Keep the same issuer for invoice creation and status reads throughout this worker's lifetime.
  const { mnemonic } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  process.on('disconnect', () => process.exit(0));
  process.on('message', async ({ id, method, params }) => {
    let response;
    try {
      response = { id, result: await handle(method, params, mnemonic) };
    } catch {
      response = { id, error: 'Spark request failed.' };
    }
    if (process.connected) process.send(response);
  });
}
