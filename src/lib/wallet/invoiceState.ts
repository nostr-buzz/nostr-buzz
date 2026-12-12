import type { WalletBackend, WalletTx } from './types';

interface InvoiceTerms {
  invoice: string;
  sats: number;
  paymentHash: string;
  createdAt: number;
  sparkInvoice?: string;
}

export async function walletInvoiceState(wallet: WalletBackend, terms: InvoiceTerms, direction: WalletTx['direction'], signal: AbortSignal): Promise<WalletTx['status'] | undefined> {
  if (wallet.lookupPaymentState) return wallet.lookupPaymentState(terms.invoice, direction);
  const recent = await wallet.listTransactions(100).catch(error => {
    if (!wallet.listLightningTransactions) throw error;
    return [];
  });
  signal.throwIfAborted();
  const row = recent.find(tx => tx.direction === direction && tx.amountSats === terms.sats &&
    (tx.paymentHash === terms.paymentHash || (!!terms.sparkInvoice && tx.sparkInvoice === terms.sparkInvoice)));
  if (row) return row.status;
  if (!wallet.listLightningTransactions) return;
  const records = await wallet.listLightningTransactions({ from: terms.createdAt, until: Math.floor(Date.now() / 1000),
    offset: 0, limit: 1, type: direction, unpaid: true, unpaidOutgoing: true, paymentHash: terms.paymentHash, signal });
  const exact = records.find(tx => tx.type === direction && tx.payment_hash === terms.paymentHash && tx.amount === terms.sats * 1000);
  if (!exact) return;
  return exact.state === 'settled' ? 'completed' : ['failed', 'expired'].includes(exact.state) ? 'failed' : 'pending';
}
