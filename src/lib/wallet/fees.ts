import type { WalletBackend } from './types';

export async function estimatePaymentFee(wallet: WalletBackend | undefined, invoice: string) {
  if (!wallet?.estimateFee) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const fee = await Promise.race([
      wallet.estimateFee(invoice),
      new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 8000); }),
    ]);
    return fee !== undefined && Number.isFinite(fee) && fee >= 0 ? fee : undefined;
  } catch {
    return undefined;
  } finally { clearTimeout(timer); }
}
