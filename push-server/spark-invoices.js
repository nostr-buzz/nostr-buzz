import { readFileSync } from 'node:fs';
import { SparkWallet } from '@buildonspark/spark-sdk';

// The parent creates the key file before starting this process. Both invoices
// and status queries must use the same issuer across requests and restarts.
const { mnemonic } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
let walletPromise;

async function handle(method, params) {
  walletPromise ??= SparkWallet.initialize({ mnemonicOrSeed: mnemonic, options: { network: 'MAINNET' } }).catch((error) => {
    walletPromise = undefined;
    throw error;
  });
  const { wallet } = await walletPromise;
  if (method === 'invoice') {
    const request = await wallet.createLightningInvoice(params);
    return { id: request.id, invoice: request.invoice.encodedInvoice };
  }
  if (method === 'status') {
    const request = await wallet.getLightningReceiveRequest(params);
    return request && { status: request.status, paymentPreimage: request.paymentPreimage };
  }
  throw new Error('Unknown Spark invoice operation.');
}

process.on('disconnect', () => process.exit(0));
process.on('message', async ({ id, method, params }) => {
  let response;
  try {
    response = { id, result: await handle(method, params) };
  } catch (error) {
    response = { id, error: error instanceof Error ? error.message : 'Spark request failed.' };
  }
  if (process.connected) process.send(response);
});
