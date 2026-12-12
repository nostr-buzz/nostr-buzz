import type { WalletBackend, WalletInvoiceReference, WalletTx } from './types';

import { finishPayment, paymentAttempt, type PaymentAttempt } from './paymentActivity';
import { walletActivityScope } from './paymentNotes';

export async function walletInvoiceState(wallet: WalletBackend, terms: WalletInvoiceReference, direction: WalletTx['direction'],
  signal: AbortSignal, attempt?: PaymentAttempt): Promise<WalletTx['status'] | undefined> {
  const scope = direction === 'outgoing' && walletActivityScope(wallet);
  const current = attempt ?? (scope ? await paymentAttempt(scope, terms.paymentHash).catch(() => undefined) : undefined);
  signal.throwIfAborted();
  const status = await lookupState(wallet, terms, direction, signal);
  signal.throwIfAborted();
  if (current?.status === 'pending' && (status === 'completed' || status === 'failed')) {
    await finishPayment(current, status, true).catch(() => undefined);
  }
  return status;
}

async function lookupState(wallet: WalletBackend, terms: WalletInvoiceReference, direction: WalletTx['direction'], signal: AbortSignal): Promise<WalletTx['status'] | undefined> {
  if (wallet.lookupPaymentState) return wallet.lookupPaymentState(terms, direction);
  const recent = await wallet.listTransactions(100).catch(error => {
    if (!wallet.listLightningTransactions) throw error;
    return [];
  });
  signal.throwIfAborted();
  const row = recent.find(tx => tx.direction === direction && tx.amountSats === terms.sats &&
    (tx.paymentHash === terms.paymentHash || (!tx.paymentHash && !!terms.sparkInvoice && tx.sparkInvoice === terms.sparkInvoice)));
  if (row) return row.status;
  if (!wallet.listLightningTransactions) return;
  const records = await wallet.listLightningTransactions({ from: terms.createdAt, until: Math.floor(Date.now() / 1000),
    offset: 0, limit: 1, type: direction, unpaid: true, unpaidOutgoing: true, paymentHash: terms.paymentHash, signal });
  const exact = records.find(tx => tx.type === direction && tx.payment_hash === terms.paymentHash && tx.amount === terms.sats * 1000);
  if (!exact) return;
  return exact.state === 'settled' ? 'completed' : ['failed', 'expired'].includes(exact.state) ? 'failed' : 'pending';
}
