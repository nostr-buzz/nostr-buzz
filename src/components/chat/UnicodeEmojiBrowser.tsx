import { Search } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { canShowEmoji } from '@/lib/emojiSupport';
import catalogue from '@/lib/unicodeEmoji.tsv?raw';

import { t } from '@/lib/i18n';
const PAGE_SIZE = 96;
const normalize = (name: string) => name.toLowerCase().replace(/[_:-]/g, ' ').trim();
const emojis = catalogue.split('\n').flatMap(line => {
  const separator = line.indexOf('\t');
  if (separator < 0) return [];
  const label = line.slice(separator + 1);
  return [{ glyph: line.slice(0, separator), label, search: normalize(label) }];
});

/**
 * Every Unicode emoji, searchable by name. With `search` the picker's own search box drives
 * it (and this one is hidden); `before` is shown above the results in the same scroll area.
 */
export default function UnicodeEmojiBrowser({ onSelect, search, before }: { onSelect: (emoji: string) => void; search?: string; before?: ReactNode }) {
  const [typed, setQuery] = useState('');
  const query = search ?? typed;
  const [limit, setLimit] = useState(PAGE_SIZE);
  const matches = useMemo(() => {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    return words.length
      ? emojis.filter(emoji => emoji.glyph === query.trim() || words.every(word => emoji.search.includes(word)))
      : emojis;
  }, [query]);
  // Only emoji this device can draw, checked as far as the page being shown.
  const { shown, more } = useMemo(() => {
    const shown: typeof matches = [];
    let index = 0;
    for (; index < matches.length && shown.length < limit; index++) {
      if (canShowEmoji(matches[index].glyph)) shown.push(matches[index]);
    }
    return { shown, more: index < matches.length };
  }, [matches, limit]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {search === undefined && <div className="relative mx-2 my-1">
        <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" aria-label={t('Search all emoji')} placeholder={t('Search all emoji')} autoComplete="off"
          className="rounded-full ps-9" value={query}
          onChange={event => { setQuery(event.target.value); setLimit(PAGE_SIZE); }} />
      </div>}
      <ScrollArea key={query} className="flex-1" style={{ paddingInlineEnd: 'calc(var(--scrollbar-rail) + 4px)' }}>
        {/* Stays empty when nothing custom matched, which lets the note below show. */}
        <div className="peer empty:hidden">{before}</div>
        <div className="grid grid-cols-8 gap-0.5 p-2">
          {shown.map(({ glyph, label }) => (
            <button key={glyph} type="button" title={label} aria-label={label} onClick={() => onSelect(glyph)}
              className="flex aspect-square min-w-0 items-center justify-center rounded-lg text-[1.75rem] leading-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              {glyph}
            </button>
          ))}
        </div>
        {shown.length === 0 && <p role="status" className="peer-[:not(:empty)]:hidden px-3 py-4 text-center text-sm text-muted-foreground">{t('No matching emoji.')}</p>}
        {more && (
          <div className="px-2 pb-2">
            <Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => setLimit(limit + PAGE_SIZE)}>{t('Show more emoji')}</Button>
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
