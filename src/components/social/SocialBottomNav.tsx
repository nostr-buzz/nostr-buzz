import { Ellipsis, type LucideIcon } from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { pathKey, scrollPageToTop } from '@/lib/keptPages';
import { cn } from '@/lib/utils';

import { isRtl, t, tf } from '@/lib/i18n';
export interface BottomNavItem {
  /** The page, for marking the current one. */
  to: string;
  /** Where the link goes (the page as it was left), when it differs from `to`. */
  href?: string;
  label: string;
  icon: LucideIcon;
  badge?: number;
}

/** One item's width with only its icon, in px: a full touch target. */
const ITEM = 48;
/** Smaller items once the reader scrolls down and the bar steps back. */
const ITEM_MINIMIZED = 40;
/** Room around the label of the selected item: the gap after the icon and the end padding. */
const LABEL_GAP = 6;
const LABEL_END = 14;
/** The icon sits in a square wider than itself; the label starts this far back into it. */
const LABEL_PULL = 10;
/** The bar reacts once the page has moved this far, so a resting thumb does not make it twitch. */
const SCROLL_THRESHOLD = 6;
/** Below this width five items, a label and the round button do not fit side by side. */
const LABEL_MIN_WIDTH = '(min-width: 400px)';
/** One curve for everything that moves together: the highlight, the widths and the label. */
const MOTION = 'duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none';

function Badge({ count }: { count?: number }) {
  if (!count) return null;
  return (
    <span aria-hidden="true" className="absolute -end-2 -top-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-bold text-primary-foreground ring-2 ring-background">
      {count > 99 ? '99+' : count}
    </span>
  );
}

/**
 * The social section's navigation on phones: a floating bar whose highlight slides to the
 * selected item, which alone shows its name. It steps back while the reader scrolls down
 * and returns when they scroll up, reach the top, touch it or move focus into it.
 * `accessory` is a round action that sits beside the bar (the compose button).
 */
export function SocialBottomNav({ items, moreItems, activePath, unseen, accessory, label }: {
  items: BottomNavItem[];
  moreItems: BottomNavItem[];
  activePath: string;
  unseen: number;
  accessory?: ReactNode;
  /** What the bar is, for screen readers. Social by default. */
  label?: string;
}) {
  const moreActive = moreItems.some((item) => item.to === activePath);
  // "More" counts everything new inside it (notifications and new badges).
  const moreBadge = moreItems.reduce((total, item) => total + (item.badge ?? 0), 0) || unseen;
  const entries = [...items.map((item) => ({ ...item, more: false })), ...(moreItems.length ? [{ to: '', label: t('More'), icon: Ellipsis, badge: moreBadge, more: true }] : [])];
  const activeIndex = entries.findIndex((entry) => (entry.more ? moreActive : entry.to === activePath));
  // Tapping the item for the page already open scrolls it to the top instead.
  const here = pathKey(useLocation().pathname);

  const [minimized, setMinimized] = useState(false);
  const [roomy, setRoomy] = useState(() => window.matchMedia(LABEL_MIN_WIDTH).matches);
  const [labelWidths, setLabelWidths] = useState<number[]>([]);
  const labels = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    const query = window.matchMedia(LABEL_MIN_WIDTH);
    const update = () => setRoomy(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  // The label's natural width, so the item and the highlight can grow to exactly fit it.
  const labelKey = entries.map((entry) => entry.label).join('|');
  // Unchanged widths set no state: a bar shown again (its page kept while away) then costs
  // nothing before it paints.
  useLayoutEffect(() => {
    const measure = () => {
      if (!labels.current.some((label) => label?.getClientRects().length)) return;
      const widths = labels.current.map((label) => Math.ceil(label?.offsetWidth ?? 0));
      setLabelWidths((shown) => (shown.length === widths.length && shown.every((width, index) => width === widths[index]) ? shown : widths));
    };
    measure();
    void document.fonts?.ready.then(measure);
  }, [labelKey]);

  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (y <= 0) setMinimized(false);
      else if (y - last > SCROLL_THRESHOLD) setMinimized(true);
      else if (last - y > SCROLL_THRESHOLD) setMinimized(false);
      else return;
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const size = minimized ? ITEM_MINIMIZED : ITEM;
  const showLabel = roomy && !minimized;
  const widthOf = (index: number) =>
    index === activeIndex && showLabel && labelWidths[index] ? size - LABEL_PULL + labelWidths[index] + LABEL_END : size;
  const highlightStyle: CSSProperties = {
    width: activeIndex < 0 ? 0 : widthOf(activeIndex),
    height: size,
    transform: `translateX(${(isRtl() ? -1 : 1) * Math.max(0, activeIndex) * size}px)`,
    opacity: activeIndex < 0 ? 0 : 1,
  };

  const itemClass = (active: boolean) => cn(
    'relative z-10 flex shrink-0 items-center overflow-hidden rounded-full text-sm font-semibold whitespace-nowrap outline-none transition-[width,height,color,transform] active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring',
    MOTION,
    active ? 'text-accent-foreground' : 'text-muted-foreground',
  );

  const body = (entry: (typeof entries)[number], index: number, active: boolean) => (
    <>
      <span className="flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
        {/* The count hangs on the icon itself, so it stays inside the item and is not cut off at its edge. */}
        <span className="relative flex">
          <entry.icon aria-hidden="true" className={cn('size-[1.375rem]', active && 'stroke-[2.4]')} />
          <Badge count={entry.badge} />
        </span>
      </span>
      <span
        ref={(node) => { labels.current[index] = node; }}
        aria-hidden="true"
        className={cn('inline-block shrink-0 transition-[opacity,filter]', MOTION, active && showLabel ? 'opacity-100 blur-0' : 'opacity-0 blur-[4px]')}
        style={{ marginInlineStart: -LABEL_PULL, paddingInlineStart: LABEL_GAP }}
      >
        {entry.label}
      </span>
    </>
  );

  return (
    <div
      className="social-bottom-nav pointer-events-none fixed inset-x-0 bottom-[calc(var(--safe-bottom)+0.75rem)] z-20 flex items-center justify-center gap-2 pe-[max(0.75rem,env(safe-area-inset-right))] ps-[max(0.75rem,env(safe-area-inset-left))] md:hidden"
      // Touching the bar or moving focus into it brings it back to full size.
      onPointerDownCapture={() => setMinimized(false)}
      onFocusCapture={() => setMinimized(false)}
    >
      <nav
        aria-label={label ?? t('Social')}
        data-minimized={minimized || undefined}
        className="pointer-events-auto relative flex items-center rounded-full border bg-background/90 p-1 shadow-lg backdrop-blur-md"
      >
        <span aria-hidden="true" className={cn('absolute top-1 start-1 rounded-full bg-accent transition-[transform,width,height,opacity]', MOTION)} style={highlightStyle} />
        {entries.map((entry, index) => {
          const active = index === activeIndex;
          const style = { width: widthOf(index), height: size };
          if (!entry.more) {
            return (
              <Link key={entry.to} to={entry.href ?? entry.to} aria-current={active ? 'page' : undefined} title={entry.label}
                onClick={(event) => {
                  if (entry.to !== here) return;
                  event.preventDefault();
                  scrollPageToTop();
                }}
                aria-label={entry.badge ? tf('{label} ({n} new)', { label: entry.label, n: entry.badge }) : entry.label} className={itemClass(active)} style={style}>
                {body(entry, index, active)}
              </Link>
            );
          }
          return (
            <DropdownMenu key="more">
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={moreBadge ? tf('More ({n} new)', { n: moreBadge }) : t('More')} className={itemClass(active)} style={style}>
                  {body(entry, index, active)}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end" sideOffset={12} className="min-w-48 motion-reduce:animate-none">
                {moreItems.map((item) => (
                  <DropdownMenuItem key={item.to} asChild>
                    <Link to={item.href ?? item.to} aria-current={item.to === activePath ? 'page' : undefined} className="min-h-11 aria-[current=page]:font-bold">
                      <item.icon aria-hidden="true" />{item.label}
                      {!!item.badge && <span className="ms-auto rounded-full bg-primary px-2 text-xs font-bold text-primary-foreground">{item.badge}<span className="sr-only">{t(' new')}</span></span>}
                    </Link>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        })}
      </nav>
      {accessory && (
        <div data-minimized={minimized || undefined}
          className={cn('pointer-events-auto shrink-0 transition-[width,height] [&>*]:size-full', MOTION, minimized ? 'size-12' : 'size-14')}>
          {accessory}
        </div>
      )}
    </div>
  );
}
