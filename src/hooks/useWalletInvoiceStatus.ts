import { useEffect, useEffectEvent, useMemo, useState } from 'react';

import { invoiceExpiresAt, readHistoryInvoice } from '@/lib/wallet/bolt11';
import { walletInvoiceState } from '@/lib/wallet/invoiceState';
import type { WalletBackend, WalletTx } from '@/lib/wallet/types';

/** Read-only reconciliation, with at most one wallet lookup in flight for this dialog. */
export function useWalletInvoiceStatus(wallet: WalletBackend | undefined, invoice: string | undefined,
  direction: WalletTx['direction'], onResult: (status: 'completed' | 'failed') => void) {
  const report = useEffectEvent(onResult);
  useEffect(() => {
    if (!wallet || !invoice) return;
    const decoded = readHistoryInvoice(invoice);
    if (!decoded) return;
    const terms = { ...decoded, sats: decoded.msats / 1000 };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      try {
        const state = await walletInvoiceState(wallet, terms, direction, controller.signal);
        if (controller.signal.aborted) return;
        if (state === 'completed' || state === 'failed') {
          report(state);
          return;
        }
      } catch { /* A disconnected wallet can answer again on the next check. */ }
      if (!controller.signal.aborted) timer = setTimeout(check, 5000);
    };
    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [wallet, invoice, direction]);
}

/** Expiry changes the payment controls even when the wallet is offline. */
export function useInvoiceExpired(invoice: string | undefined) {
  const deadline = useMemo(() => invoice && invoiceExpiresAt(invoice), [invoice]);
  const [expiredAt, setExpiredAt] = useState<number>();
  useEffect(() => {
    if (!deadline) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const remaining = deadline * 1000 - Date.now();
      if (remaining <= 0) setExpiredAt(deadline);
      else timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
    };
    check();
    return () => clearTimeout(timer);
  }, [deadline]);
  return !!deadline && deadline === expiredAt;
}
