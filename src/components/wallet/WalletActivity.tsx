import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { SatsInput } from '@/components/wallet/SatsInput';
import { locale, t, tf } from '@/lib/i18n';
import { wholeSats } from '@/lib/wallet/amount';
import { walletInvoiceState } from '@/lib/wallet/invoiceState';
import { dailyLimit, trackedPayments, setDailyLimit, type PaymentAttempt } from '@/lib/wallet/paymentActivity';
import { walletActivityScope } from '@/lib/wallet/paymentNotes';
import type { WalletBackend } from '@/lib/wallet/types';

/** What to show: payments still on their way (on the wallet page), or the limit and past checks (in settings). */
type Part = 'pending' | 'settings';

export function WalletActivity({ backend, part }: { backend: WalletBackend; part: Part }) {
  const scope = walletActivityScope(backend);
  return scope ? <Activity key={scope} backend={backend} scope={scope} part={part} /> : null;
}

function Activity({ backend, scope, part }: { backend: WalletBackend; scope: string; part: Part }) {
  const activity = useQuery({
    queryKey: ['wallet', 'pending-attempts', scope], queryFn: () => trackedPayments(scope), refetchInterval: 30_000,
  });
  return <>
    {part === 'settings' && <LimitSetting scope={scope} />}
    {activity.isError && <p role="alert">{t('Could not read saved payments on this device.')}</p>}
    {part === 'pending' && !!activity.data?.pending.length && <section className="rounded-2xl border bg-card p-4">
      <h2 className="font-semibold">{t('Pending payments')}</h2>
      <ul className="divide-y">{activity.data.pending.map(attempt =>
        <TrackedPaymentRow key={attempt.attemptId} backend={backend} attempt={attempt} />)}</ul>
    </section>}
    {part === 'settings' && !!activity.data?.checked.length && <details className="rounded-2xl border bg-card p-4">
      <summary className="cursor-pointer font-semibold">{t('Recently resolved payments')}</summary>
      <ul className="divide-y">{activity.data.checked.map(attempt =>
        <TrackedPaymentRow key={attempt.attemptId} backend={backend} attempt={attempt} />)}</ul>
    </details>}
  </>;
}

function TrackedPaymentRow({ backend, attempt }: { backend: WalletBackend; attempt: PaymentAttempt }) {
  const client = useQueryClient();
  const check = useQuery({
    queryKey: ['wallet', 'payment-check', attempt.scope, attempt.attemptId],
    queryFn: async ({ signal }) => {
      const status = await walletInvoiceState(backend, attempt, 'outgoing', signal, attempt);
      signal.throwIfAborted();
      if (status === 'completed' || status === 'failed') {
        void client.invalidateQueries({ queryKey: ['wallet', 'txs'] });
      }
      return status ?? 'pending';
    },
    enabled: attempt.status === 'pending',
    retry: false,
    refetchInterval: query => ['completed', 'failed'].includes(query.state.data ?? '') ? false : 30_000,
  });
  const state = attempt.status === 'pending' ? check.data ?? 'pending' : attempt.status;
  const status = state === 'completed' ? t('Completed') : state === 'failed' ? t('Failed') : t('Pending');
  return <li className="space-y-1 py-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>{tf('{n} sats', { n: attempt.sats.toLocaleString(locale()) })}</strong>
      <span role="status">{status}</span>
    </div>
    <time className="text-muted-foreground" dateTime={new Date(attempt.started).toISOString()}>{new Date(attempt.started).toLocaleString(locale())}</time>
    <details><summary className="cursor-pointer">{t('Payment hash')}</summary><code dir="ltr" className="block select-all break-all">{attempt.paymentHash}</code></details>
    {check.isError && <p role="status">{t('Transaction history is unavailable.')}</p>}
    {state === 'pending' && <Button variant="outline" size="sm" disabled={check.isFetching} onClick={() => void check.refetch()}>
      {t('Check status again')}
    </Button>}
  </li>;
}

function LimitSetting({ scope }: { scope: string }) {
  const client = useQueryClient();
  const id = useId();
  const queryKey = ['wallet', 'automatic-limit', scope];
  const limit = useQuery({ queryKey, queryFn: async () => (await dailyLimit(scope)) ?? null });
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const value = draft ?? String(limit.data ?? '');
  const save = async () => {
    setSaving(true);
    setMessage('');
    try {
      const sats = value.trim() ? wholeSats(value) : undefined;
      await setDailyLimit(scope, sats);
      client.setQueryData(queryKey, sats ?? null);
      setDraft(undefined);
      setMessage(t('Saved'));
    } catch {
      setMessage(t('Could not save the daily limit.'));
    } finally { setSaving(false); }
  };
  return <details className="rounded-2xl border bg-card p-4">
    <summary className="cursor-pointer font-semibold">{t('Daily automatic payment limit')}</summary>
    <p id={id + '-hint'} className="my-3 text-sm text-muted-foreground">{t('Applies to quick zaps and automatic renewals on this device. Counts the payment amount before fees and resets at local midnight. Leave blank for no limit.')}</p>
    <label htmlFor={id} className="text-sm">{t('Amount in sats')}</label>
    <div className="mt-1 flex items-start gap-2">
      <div className="flex-1"><SatsInput id={id} aria-describedby={id + '-hint'} value={value} disabled={!limit.isSuccess || saving}
        onValueChange={text => { setDraft(text); setMessage(''); }} /></div>
      <Button variant="outline" disabled={!limit.isSuccess || saving || draft === undefined || (!!value.trim() && !wholeSats(value))} onClick={() => void save()}>{t('Save')}</Button>
    </div>
    {limit.isError && <Button variant="ghost" onClick={() => void limit.refetch()}>{t('Try again')}</Button>}
    <p role="status" className="text-sm">{message}</p>
  </details>;
}
