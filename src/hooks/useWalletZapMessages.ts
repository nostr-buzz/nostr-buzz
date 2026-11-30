import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { useQuery } from '@tanstack/react-query';
import { verifyEvent } from 'nostr-tools';

import { readHistoryInvoice } from '@/lib/wallet/bolt11';
import type { WalletTx } from '@/lib/wallet/types';

/** Recover the signed comment on an older zap. Only the wallet determines which invoices belong in history. */
export function walletZapMessages(rows: WalletTx[], receipts: NostrEvent[], owner: string) {
  const messages: Record<string, string> = {};
  for (const receipt of receipts) {
    if (receipt.kind !== 9735) continue;
    const encoded = receipt.tags.find(([tag]) => tag === 'bolt11')?.[1];
    const raw = receipt.tags.find(([tag]) => tag === 'description')?.[1];
    if (typeof encoded !== 'string' || !encoded || encoded.length > 16_384 ||
        typeof raw !== 'string' || !raw || raw.length > 65_536) continue;
    const invoice = readHistoryInvoice(encoded);
    if (!invoice?.descriptionHash) continue;
    const matching = rows.filter(tx => tx.paymentHash === invoice.paymentHash && tx.descriptionHash === invoice.descriptionHash);
    if (!matching.length || hex.encode(sha256(new TextEncoder().encode(raw))) !== invoice.descriptionHash) continue;
    try {
      const request: NostrEvent = JSON.parse(raw);
      if (request.kind !== 9734 || !request.content.trim() || !verifyEvent(request) || !verifyEvent(receipt)) continue;
      const recipients = request.tags.filter(([tag]) => tag === 'p');
      if (recipients.length !== 1 || !receipt.tags.some(([tag, value]) => tag === 'p' && value === recipients[0][1])) continue;
      for (const tx of matching) {
        if ((tx.direction === 'incoming' ? recipients[0][1] : request.pubkey) === owner) messages[tx.id] = request.content.trim();
      }
    } catch {
      // Ignore malformed relay data and keep the authenticated wallet row.
    }
  }
  return messages;
}

export function useWalletZapMessages(owner: string | undefined, rows: WalletTx[] | undefined) {
  const { nostr } = useNostr();
  const missing = rows?.filter(tx => tx.status === 'completed' && !tx.message && tx.paymentHash && tx.descriptionHash) ?? [];
  return useQuery({
    queryKey: ['wallet', 'zap-messages', owner, missing.map(tx => [tx.id, tx.direction, tx.paymentHash, tx.descriptionHash])],
    enabled: !!owner && missing.length > 0,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!owner || !missing.length) return {};
      const filters: NostrFilter[] = [];
      if (missing.some(tx => tx.direction === 'incoming')) filters.push({ kinds: [9735], '#p': [owner], limit: 150 });
      if (missing.some(tx => tx.direction === 'outgoing')) filters.push({ kinds: [9735], '#P': [owner], limit: 150 });
      const receipts = await nostr.query(filters, { signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]) });
      return walletZapMessages(missing, receipts, owner);
    },
  });
}
