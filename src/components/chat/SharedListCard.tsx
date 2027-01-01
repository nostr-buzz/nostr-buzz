import { Check, Clock, ListChecks, Pencil, Plus, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';

import { UserAvatar } from '@/components/chat/UserAvatar';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { LIST_ITEM_MAX, LIST_ITEMS_MAX, type ListChange, listLines, newItemId, type SharedList } from '@/lib/dm/sharedList';
import type { ChatMessage } from '@/lib/dm/types';
import { locale, t, tf } from '@/lib/i18n';
import { foldText } from '@/lib/search';
import { cn } from '@/lib/utils';

/** A longer list starts folded, so it doesn't fill the chat. */
const FOLDED = 10;

const round = 'grid size-11 shrink-0 place-items-center rounded-full outline-none hover:bg-current/10 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40';

/** A list in a chat: tap an item to tick it, tap it again to take the tick back. */
export function SharedListCard({ message, list, canChange, showWho }: {
  message: ChatMessage;
  list: SharedList;
  canChange: boolean;
  /** Groups: whoever ticked an item shows beside it. */
  showWho: boolean;
}) {
  const { changeList } = useDM();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const { items } = list;
  const ticked = items.filter((item) => item.done);
  const folded = !open && items.length > FOLDED + 2;
  const n = (value: number) => value.toLocaleString(locale());
  const removing = editing && canChange;

  const change = (changes: ListChange[]) => {
    changeList(message, changes).catch((error: unknown) =>
      toast({ title: t('Could not change the list'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }));
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const [line] = listLines(text);
    if (!line) return;
    setText('');
    // Something bought before is needed again: its tick goes, and the list stays short.
    const same = items.find((item) => foldText(item.text) === foldText(line));
    if (same) {
      if (same.done) change([{ id: same.id, text: same.text, state: 'open' }]);
      return;
    }
    setOpen(true);
    change([{ id: newItemId(), text: line, state: 'open' }]);
  };

  return (
    <div className="grid w-72 max-w-full gap-1 py-1">
      <div className="flex items-center gap-2">
        <ListChecks className="size-5 shrink-0" aria-hidden="true" />
        <p dir="auto" className="min-w-0 flex-1 text-base font-semibold wrap-anywhere">{list.title}</p>
        {canChange && items.length > 0 && (
          <button type="button" className={cn(round, '-my-1 -me-2')} aria-pressed={editing} aria-label={editing ? t('Done') : t('Edit list')} onClick={() => setEditing(!editing)}>
            {editing ? <Check className="size-4" aria-hidden="true" /> : <Pencil className="size-4" aria-hidden="true" />}
          </button>
        )}
      </div>
      <ul aria-label={list.title}>
        {(folded ? items.slice(0, FOLDED) : items).map((item) => (
          <li key={item.id} className="flex items-center">
            <button
              type="button"
              role="checkbox"
              aria-checked={item.done}
              disabled={!canChange}
              onClick={() => change([{ id: item.id, text: item.text, state: item.done ? 'open' : 'done' }])}
              className="-mx-2 flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-1.5 text-start text-base leading-snug outline-none enabled:hover:bg-current/5 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
            >
              <span aria-hidden="true" className={cn('grid size-5 shrink-0 place-items-center rounded-md border-2 border-current/50', item.done && 'border-primary bg-primary text-primary-foreground')}>
                {item.done && <Check className="size-3.5" strokeWidth={3} />}
              </span>
              <span dir="auto" className={cn('min-w-0 flex-1 wrap-anywhere', item.done && 'line-through opacity-70')}>{item.text}</span>
              {showWho && item.by && <UserAvatar pubkey={item.by} className="size-5 text-[0.5rem]" />}
            </button>
            {removing && (
              <button type="button" className={cn(round, '-me-2')} aria-label={tf('Remove {name}', { name: item.text })} onClick={() => change([{ id: item.id, text: item.text, state: 'gone' }])}>
                <X className="size-4" aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {items.length > FOLDED + 2 && (
        <button type="button" aria-expanded={!folded} onClick={() => setOpen(folded)}
          className="min-h-11 rounded-xl text-start text-sm font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {folded ? t('Show more') : t('Show less')}
        </button>
      )}
      {removing && ticked.length > 0 && (
        <button type="button" onClick={() => change(ticked.map(({ id, text: was }) => ({ id, text: was, state: 'gone' })))}
          className="min-h-11 rounded-xl border border-current/20 px-3 text-sm font-semibold outline-none hover:bg-current/5 focus-visible:ring-2 focus-visible:ring-ring">
          {t('Remove ticked items')}
        </button>
      )}
      {canChange && items.length < LIST_ITEMS_MAX && (
        <form onSubmit={add} className="flex items-center rounded-xl border border-current/20 ps-3">
          {/* Its own long press and right click (to paste), not the message's menu. */}
          <input value={text} maxLength={LIST_ITEM_MAX} dir="auto" enterKeyHint="done" aria-label={t('Add item')} placeholder={t('Add item')}
            onChange={(event) => setText(event.target.value)}
            onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()}
            className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none select-text placeholder:text-current placeholder:opacity-70" />
          <button type="submit" disabled={!text.trim()} className={round} aria-label={t('Add')}><Plus className="size-5" aria-hidden="true" /></button>
        </form>
      )}
      <p className="flex flex-wrap items-center gap-x-2 text-xs opacity-80">
        {tf('{n} of {total} done', { n: n(ticked.length), total: n(items.length) })}
        {list.waiting && <span role="status" className="flex items-center gap-1"><Clock className="size-3" aria-hidden="true" />{t('Sends when online')}</span>}
      </p>
    </div>
  );
}
