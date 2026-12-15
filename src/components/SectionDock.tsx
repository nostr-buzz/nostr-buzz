import { LayoutGrid, MessageCircle, Newspaper, Search } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';

import { openGlobalSearch } from '@/lib/globalSearch';
import { t, tf } from '@/lib/i18n';
import { keptPageHref, pathKey, scrollPageToTop } from '@/lib/keptPages';
import { cn } from '@/lib/utils';

const destinations = [
  { to: '/', label: 'Messenger', icon: MessageCircle },
  { to: '/social', label: 'Social', icon: Newspaper },
  { to: '/social/more', label: 'More', icon: LayoutGrid },
] as const;

function currentTab(path: string) {
  if (path === '/' || path.startsWith('/chat/') || path.startsWith('/join/')) return '/';
  if (path === '/social/more') return '/social/more';
  if (path === '/social' || path.startsWith('/social/') || path.startsWith('/rooms/') ||
    /^\/(?:npub|nprofile|note|nevent|naddr)1/i.test(path)) return '/social';
  return '/social/more';
}

/** The persistent mobile bar, also available on the lightweight signed-out landing. */
export function SectionDock({ messenger = 0, social = 0, showSearch }: { messenger?: number; social?: number; showSearch: boolean }) {
  const path = pathKey(useLocation().pathname);
  const selected = currentTab(path);

  return (
    <nav aria-label={t('Sections')} data-search={showSearch || undefined}
      className="mobile-section-nav safe-sides fixed inset-x-0 bottom-0 z-30 h-[var(--mobile-nav-height)] bg-background pb-[var(--safe-bottom)] md:hidden">
      {showSearch && (
        <div className="mx-auto max-w-lg px-4 pt-2">
          <button type="button" aria-haspopup="dialog" aria-label={t('Search everything')}
            onClick={event => openGlobalSearch(event.currentTarget)}
            className="relative flex h-11 w-full items-center justify-center rounded-full border border-foreground/10 bg-muted/75 px-12 text-base text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-colors dark:bg-neutral-900">
            <Search aria-hidden="true" className="absolute start-4 size-5 text-foreground" />
            {t('Search')}
          </button>
        </div>
      )}
      <div className="mx-auto grid h-16 max-w-lg grid-cols-3 items-stretch px-2">
        {destinations.map(({ to, label, icon: Icon }) => {
          const active = to === selected;
          const count = to === '/' ? messenger : to === '/social' ? social : 0;
          return (
            <Link key={to} to={to === '/social' ? keptPageHref(to) : to}
              aria-current={active ? 'location' : undefined}
              aria-label={count ? tf('{label} ({n} new)', { label: t(label), n: count }) : undefined}
              onClick={event => {
                if (to !== path || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                event.preventDefault();
                const inbox = to === '/' ? document.querySelector<HTMLElement>('[data-messenger-inbox]') : null;
                scrollPageToTop(inbox ?? window);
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
