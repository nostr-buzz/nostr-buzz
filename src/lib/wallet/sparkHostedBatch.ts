import { readHistoryInvoice } from './bolt11';

export interface HostedBatchItem {
  index: number;
  id: string;
  params: Record<string, unknown>;
  problem?: string;
}

/** Validate correlation before dispatch. One ambiguous entry must not debit the same invoice twice. */
export function hostedBatchItems(params: unknown): HostedBatchItem[] | undefined {
  if (!params || typeof params !== 'object' || !('invoices' in params) || !Array.isArray(params.invoices) ||
      !params.invoices.length || params.invoices.length > 16) return;
  const ids = new Map<string, number>();
  const hashes = new Map<string, number>();
  const items = params.invoices.map((value: unknown, index) => {
    const fields: Record<string, unknown> = value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown> : {};
    const hash = typeof fields.invoice === 'string' ? readHistoryInvoice(fields.invoice)?.paymentHash : undefined;
    const supplied = fields.id;
    const validId = typeof supplied === 'string';
    const id = (validId && supplied) || hash || '';
    ids.set(id, (ids.get(id) ?? 0) + 1);
    if (hash) hashes.set(hash, (hashes.get(hash) ?? 0) + 1);
    return { id, hash, index, params: fields, invalidId: supplied !== undefined && !validId };
  });
  return items.map(({ id, hash, index, params, invalidId }) => {
    let problem: string | undefined;
    if (invalidId) problem = 'Invalid invoice item ID.';
    else if (!hash) problem = 'Invalid mainnet BOLT11 invoice.';
    else if ((ids.get(id) ?? 0) > 1 || (hashes.get(hash) ?? 0) > 1) problem = 'Duplicate invoice or item ID in this batch.';
    return { id, index, params, problem };
  });
}
