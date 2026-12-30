import { Check, Play } from 'lucide-react';
import type { ReactNode } from 'react';

import { BlobImage } from '@/components/media/BlobMedia';
import { ownPictureSmall } from '@/lib/social/themePresets';
import { type LookTheme, mix, readableOn, themeColors } from '@/lib/social/themes';
import { cn } from '@/lib/utils';

/** A look in small: its picture, its colours, and a page drawn in them. */
export function ThemePreview({ theme, large, className }: { theme: LookTheme; /** More of the picture around a smaller page. */ large?: boolean; className?: string }) {
  const colors = themeColors(theme);
  const { media } = theme;
  const own = media && ownPictureSmall(media.url);
  return (
    <span aria-hidden="true" className={cn('relative block overflow-hidden', className)} style={{ backgroundColor: theme.background }}>
      {own ? <img src={own} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 size-full object-cover" />
        : media && !media.type.startsWith('video/') ? <BlobImage src={media.url} className="absolute! inset-0 size-full" fallback={<span />} />
        : media && <Play className="absolute end-2 top-2 size-4" style={{ color: theme.text }} />}
      <span className={cn('absolute bottom-0 flex flex-col gap-[6%] rounded-t-xl shadow-lg shadow-black/15', large ? 'inset-x-[27%] top-[34%] px-[5%] pt-[5%]' : 'inset-x-[14%] top-[16%] px-[9%] pt-[8%]')} style={{ backgroundColor: colors.card }}>
        <span className="flex items-center gap-2">
          <span className="size-6 shrink-0 rounded-full" style={{ backgroundColor: theme.primary }} />
          <span className="h-2 w-1/2 rounded-full" style={{ backgroundColor: colors.foreground }} />
        </span>
        <span className="h-1.5 w-full rounded-full" style={{ backgroundColor: mix(colors.card, colors.foreground, 0.4) }} />
        <span className="h-1.5 w-3/4 rounded-full" style={{ backgroundColor: mix(colors.card, colors.foreground, 0.4) }} />
        <span className="mt-0.5 h-4 w-12 rounded-full" style={{ backgroundColor: theme.primary }} />
      </span>
    </span>
  );
}

export function ThemeCard({ theme, title, by, selected, onSelect, large, className }: { theme: LookTheme; title: string; large?: boolean; by?: ReactNode; selected: boolean; onSelect: () => void; className?: string }) {
  return (
    <li className={cn('min-w-0 [contain-intrinsic-size:auto_11rem] [content-visibility:auto]', className)}>
      <button type="button" aria-pressed={selected} onClick={onSelect}
        className={cn('group relative block w-full overflow-hidden rounded-2xl border bg-card text-start shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.98] motion-safe:transition-[transform,box-shadow,border-color] motion-safe:duration-200 hover:shadow-md motion-safe:hover:-translate-y-0.5',
          selected && 'border-primary')}>
        <ThemePreview theme={theme} large={large} className={cn('w-full', large ? 'aspect-[16/10]' : 'aspect-[4/3]')} />
        <span className="block px-3 py-2">
          <span className="block truncate text-sm font-semibold" dir="auto">{title}</span>
          {by && <span className="block truncate text-xs text-muted-foreground">{by}</span>}
        </span>
        {selected && (
          <span className="absolute end-2 top-2 grid size-6 place-items-center rounded-full shadow-md motion-safe:animate-in motion-safe:zoom-in-50" style={{ backgroundColor: theme.primary, color: readableOn(theme.primary) }}><Check aria-hidden="true" className="size-4" /></span>
        )}
      </button>
    </li>
  );
}
