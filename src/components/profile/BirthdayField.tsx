import { Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { locale, t } from '@/lib/i18n';

export interface BirthdayDraft { year: string; month: string; day: string }

const number = (value: number) => new Intl.NumberFormat(locale(), { useGrouping: false }).format(value);

/** Month, day and year of a birthday, each optional. */
export function BirthdayField({ value, bad, onChange }: { value: BirthdayDraft; bad: boolean; onChange: (value: BirthdayDraft) => void }) {
  const { year, month, day } = value;
  // Gregorian months by their number, whatever calendar the language prefers: that is what is saved.
  const monthName = new Intl.DateTimeFormat(locale(), { month: 'long', timeZone: 'UTC', calendar: 'gregory' });
  const months = Array.from({ length: 12 }, (_, index) => ({ value: String(index + 1), label: monthName.format(Date.UTC(2000, index, 15)), keywords: [String(index + 1)] }));
  // Without a year, February may have 29.
  const length = month ? new Date(Date.UTC(year.length === 4 ? Number(year) : 2000, Number(month), 0)).getUTCDate() : 31;
  const days = Array.from({ length }, (_, index) => ({ value: String(index + 1), label: number(index + 1), keywords: [String(index + 1)] }));
  return (
    <div>
      <div className="flex gap-2">
        <Combobox value={month || undefined} options={months} placeholder={t('Month')} aria-label={t('Month')} className="h-11 min-w-0 flex-[1.4] rounded-lg" onValueChange={(next) => onChange({ ...value, month: next })} />
        <Combobox value={day || undefined} options={days} placeholder={t('Day')} aria-label={t('Day')} disabled={!month} className="h-11 min-w-0 flex-1 rounded-lg" onValueChange={(next) => onChange({ ...value, day: next })} />
        <Input inputMode="numeric" value={year} placeholder={t('Year')} aria-label={t('Year')} aria-invalid={bad} maxLength={4} className="h-11 min-w-0 flex-1 rounded-lg" onChange={(event) => onChange({ ...value, year: event.target.value.replace(/\D/g, '') })} />
        {(year || month || day) && <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 rounded-full" aria-label={t('Remove birthday')} onClick={() => onChange({ year: '', month: '', day: '' })}><Trash2 /></Button>}
      </div>
      {bad && <p role="status" className="mt-1.5 px-1 text-xs text-destructive">{t('This is not a date.')}</p>}
    </div>
  );
}
