import type { CSSProperties } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { t, tf } from '@/lib/i18n';
import { MORE_PATH, keptPageHref, pathKey, scrollPageToTop, sectionHref } from '@/lib/keptPages';
import { sectionDestinations } from '@/lib/sectionNavigation';
import { cn } from '@/lib/utils';

function currentTab(path: string) {
  if (path === '/' || path.startsWith('/chat/') || path.startsWith('/join/')) return '/';
  if (path === '/social' || path.startsWith('/social/') || path.startsWith('/rooms/') ||
    /^\/(?:npub|nprofile|note|nevent|naddr)1/i.test(path)) return '/social';
  return MORE_PATH;
}

/**
 * From another section, Hive comes back to the page it was left on, as the desktop switcher does.
 * Inside Hive, the tab goes to Hive home.
 */
function hiveHref(inHive: boolean) {
  const left = inHive ? '/social' : sectionHref('social');
  return left === '/social' ? keptPageHref(left) : left;
}

/** The phone's three sections: a pane of glass over the page, with a drop that flows to the open one. */
export function SectionDock({ messenger = 0, social = 0 }: { messenger?: number; social?: number }) {
  const path = pathKey(useLocation().pathname);
  const selected = currentTab(path);
  const place = sectionDestinations.findIndex(({ to }) => to === selected);

  return (
    <nav aria-label={t('Sections')} className="mobile-section-nav safe-sides md:hidden">
      <div className="dock-glass">
        <span aria-hidden="true" className="dock-drop" style={{ '--place': place } as CSSProperties}>
          {/* A new drop each time, so its stretch plays again. */}
          <span key={place} />
        </span>
        {sectionDestinations.map(({ to, label, icon: Icon }) => {
          const active = to === selected;
          const count = to === '/' ? messenger : to === '/social' ? social : 0;
          return (
            <Link key={to} to={to !== '/social' ? to : hiveHref(active)}
              aria-current={active ? 'location' : undefined}
              aria-label={count ? tf('{label} ({n} new)', { label: t(label), n: count }) : undefined}
              onClick={event => {
                if (to !== path || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                event.preventDefault();
                const inbox = to === '/' ? document.querySelector<HTMLElement>('[data-messenger-inbox]') : null;
                scrollPageToTop(inbox ?? undefined);
              }}
              className={cn(
                'relative flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-full text-xs leading-tight select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-safe:transition-[color,scale] motion-safe:duration-200 motion-safe:active:scale-92',
                active ? 'font-bold text-primary-foreground' : 'font-medium text-foreground/80',
              )}>
              <span className="relative">
                <Icon aria-hidden="true" className={cn('size-5.5', active && 'stroke-[2.5]')} />
                {count > 0 && <span aria-hidden="true" className={cn('absolute -top-1.5 start-3.5 min-w-4 rounded-full px-1 text-center text-[10px] leading-4 font-bold',
                  active ? 'bg-primary-foreground text-primary' : 'bg-primary text-primary-foreground')}>
                  {count > 99 ? '99+' : count}
                </span>}
              </span>
              <span className="max-w-full truncate px-1">{t(label)}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
