import { ArrowDown, ArrowUp, Pencil, X } from 'lucide-react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { t, tf } from '@/lib/i18n';

const action = 'rounded-full pointer-coarse:size-11';

/** Things in the person's own order: move one up or down, change it, or take it out. */
export function OrderList<T extends { key: string; name: string }>({ items, label, render, onOrder, onEdit, canEdit, onRemove, canRemove, disabled }: {
  items: readonly T[];
  label: string;
  render: (item: T) => ReactNode;
  onOrder: (items: T[]) => void;
  onEdit?: (item: T) => void;
  canEdit?: (item: T) => boolean;
  onRemove: (item: T) => void;
  canRemove?: (item: T) => boolean;
  disabled?: boolean;
}) {
  const move = (index: number, by: number) => {
    const next = [...items];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onOrder(next);
  };
  return (
    <ol aria-label={label} className="divide-y rounded-2xl border px-3">
      {items.map((item, index) => {
        const { name } = item;
        return (
          <li key={item.key} className="flex min-h-14 items-center gap-1 pointer-coarse:gap-0">
            {render(item)}
            {onEdit && (canEdit?.(item) ?? true) && <Button type="button" variant="ghost" size="icon" className={action} disabled={disabled} aria-label={tf('Edit {name}', { name })} title={t('Edit')} onClick={() => onEdit(item)}><Pencil /></Button>}
            <Button type="button" variant="ghost" size="icon" className={action} disabled={disabled || index === 0} aria-label={tf('Move {name} up', { name })} onClick={() => move(index, -1)}><ArrowUp /></Button>
            <Button type="button" variant="ghost" size="icon" className={action} disabled={disabled || index === items.length - 1} aria-label={tf('Move {name} down', { name })} onClick={() => move(index, 1)}><ArrowDown /></Button>
            {(canRemove?.(item) ?? true) && <Button type="button" variant="ghost" size="icon" className={action} disabled={disabled} aria-label={tf('Remove {name}', { name })} onClick={() => onRemove(item)}><X /></Button>}
          </li>
        );
      })}
    </ol>
  );
}
