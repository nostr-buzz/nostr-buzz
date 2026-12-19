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

/** The persistent mobile bar, also available on the lightweight signed-out landing. */
export function SectionDock({ messenger = 0, social = 0 }: { messenger?: number; social?: number }) {
  const path = pathKey(useLocation().pathname);
  const selected = currentTab(path);

  return (
    <nav aria-label={t('Sections')}
      className="mobile-section-nav safe-sides relative z-30 shrink-0 h-[var(--mobile-nav-height)] bg-background pb-[var(--safe-bottom)] md:hidden">
      <div className="mx-auto grid h-full max-w-lg grid-cols-3 items-stretch px-2">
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
                'group flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl text-xs leading-tight font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors',
                active ? 'font-semibold text-foreground dark:text-white' : 'text-muted-foreground hover:text-foreground dark:text-neutral-400',
              )}>
              <span className={cn('relative grid h-8 w-14 place-items-center rounded-full motion-safe:transition-colors',
                active ? 'bg-foreground/10 dark:bg-neutral-800' : 'group-active:bg-muted')}>
                <Icon aria-hidden="true" className={cn('size-5', active && 'stroke-[2.5]')} />
                {count > 0 && <span aria-hidden="true" className="absolute -top-px end-0 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-bold text-primary-foreground">
                  {count > 99 ? '99+' : count}
                </span>}
              </span>
              <span>{t(label)}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
