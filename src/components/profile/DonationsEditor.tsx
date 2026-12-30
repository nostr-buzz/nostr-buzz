import { Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { t, tf } from '@/lib/i18n';
import { badPayment, PAYMENT_OPTIONS, type PaymentDraft } from '@/lib/social/profileLinks';

/** Where supporters can send money: one address of each type. */
export function DonationsEditor({ drafts, onChange }: { drafts: readonly PaymentDraft[]; onChange: (drafts: PaymentDraft[]) => void }) {
  const free = PAYMENT_OPTIONS.filter(({ value }) => !drafts.some(({ type }) => type === value));
  const change = (index: number, part: Partial<PaymentDraft>) => onChange(drafts.map((draft, place) => place === index ? { ...draft, ...part } : draft));
  return (
    <div className="space-y-3">
      {drafts.map((draft, index) => {
        const own = PAYMENT_OPTIONS.find(({ value }) => value === draft.type) ?? { value: draft.type, label: draft.type };
        const bad = badPayment(draft);
        return (
          <div key={draft.type} role="group" aria-label={own.label}>
            <div className="flex flex-wrap gap-2">
              <Combobox value={draft.type} searchable options={[own, ...free]} aria-label={t('Type')} className="h-11 w-full rounded-lg sm:w-2/5" onValueChange={(type) => change(index, { type })} />
              <div className="flex min-w-48 flex-1 gap-2">
                <Input value={draft.address} dir="ltr" maxLength={300} placeholder={t('Address')} aria-label={t('Address')} aria-invalid={bad} autoCapitalize="off" spellCheck={false}
                  className="h-11 min-w-0 flex-1 rounded-lg" onChange={(event) => change(index, { address: event.target.value })} />
                <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 rounded-full" aria-label={tf('Remove {name}', { name: own.label })} onClick={() => onChange(drafts.filter((_, place) => place !== index))}><Trash2 /></Button>
              </div>
            </div>
            {bad && <p role="status" className="mt-1.5 px-1 text-xs text-destructive">{t('That address is not valid')}</p>}
          </div>
        );
      })}
      {free.length > 0 && (
        <Button type="button" variant="outline" className="h-11 w-full rounded-xl border-dashed" onClick={() => onChange([...drafts, { type: free[0].value, address: '' }])}><Plus /> {t('Add donation')}</Button>
      )}
    </div>
  );
}
