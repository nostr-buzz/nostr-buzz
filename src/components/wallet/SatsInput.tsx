import { type ComponentProps, useId } from 'react';

import { Input } from '@/components/ui/input';
import { t } from '@/lib/i18n';
import { wholeSats } from '@/lib/wallet/amount';

type Props = Omit<ComponentProps<typeof Input>, 'value' | 'onChange'> & {
  value: string;
  onValueChange(value: string): void;
  maximum?: number;
};

export function SatsInput({ value, onValueChange, maximum, 'aria-describedby': description, ...props }: Props) {
  const message = useId();
  const invalid = value !== '' && !wholeSats(value, maximum);
  return <>
    <Input {...props} inputMode="numeric" value={value} onChange={event => onValueChange(event.target.value)}
      aria-invalid={invalid} aria-describedby={[description, invalid && message].filter(Boolean).join(' ') || undefined} />
    {invalid && <p id={message} className="mt-1 text-sm text-destructive">{t('Enter a valid amount in whole sats.')}</p>}
  </>;
}
