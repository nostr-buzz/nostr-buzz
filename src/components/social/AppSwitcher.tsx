import { Check, ChevronDown, MessageCircle, Newspaper, Search, Settings, Video, Wallet } from 'lucide-react';
import { useRef } from 'react';
import { Link } from 'react-router-dom';

import { Logo } from '@/components/brand/Brand';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useSectionCounts } from '@/hooks/useSectionCounts';
import { openGlobalSearch } from '@/lib/globalSearch';
import { sectionHref } from '@/lib/keptPages';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
const destinations = [
  { id: 'messenger', to: '/', label: t('Messenger'), icon: MessageCircle },
  { id: 'social', to: '/social', label: t('Social'), icon: Newspaper },
  { id: 'meeting', to: '/meeting', label: t('Meeting'), icon: Video },
  { id: 'wallet', to: '/wallet', label: t('Wallet'), icon: Wallet },
  { id: 'settings', to: '/settings', label: t('Settings'), icon: Settings },
] as const;
type App = typeof destinations[number]['id'];

/** Keep the wordmark when the surrounding sidebar or header has room for it. */
export function AppSwitcher({ current, className, compactBelow }: { current?: App; className?: string; compactBelow?: 'sm' | 'xl' }) {
  const compact = compactBelow === 'xl' ? 'max-xl:hidden' : compactBelow === 'sm' ? 'max-sm:hidden' : undefined;
  const trigger = useRef<HTMLButtonElement>(null);
  const openingSearch = useRef(false);
  const counts = useSectionCounts();
  const waiting: Partial<Record<App, number>> = { messenger: counts.messenger, social: counts.social };
  // Something is waiting in a section other than this one.
  const elsewhere = destinations.some(({ id }) => id !== current && (waiting[id] ?? 0) > 0);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label={t('Switch section')}
          title={t('Switch section')}
          className={cn(
            'group flex min-h-11 shrink-0 items-center gap-1 rounded-xl px-2 hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[state=open]:bg-accent motion-safe:transition-colors',
            className,
          )}
        >
          <span className="relative flex items-center">
            <Logo markClassName="size-7" wordmarkClassName={compact} />
            {elsewhere && <span aria-hidden="true" className="absolute -top-0.5 start-5 size-2.5 rounded-full bg-primary ring-2 ring-background" />}
          </span>
          <ChevronDown aria-hidden="true" className={cn('size-4 text-muted-foreground group-data-[state=open]:rotate-180 motion-safe:transition-transform', compact)} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={8} onCloseAutoFocus={event => {
        if (openingSearch.current) {
          event.preventDefault();
          openingSearch.current = false;
          openGlobalSearch(trigger.current);
        }
      }} className="w-56 rounded-2xl p-1.5 motion-reduce:animate-none">
        <DropdownMenuItem className="min-h-11 cursor-pointer gap-3 rounded-xl px-3 font-medium" onSelect={() => { openingSearch.current = true; }}>
          <Search className="size-5" aria-hidden="true" />
          {t('Search everything')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {destinations.map(({ id, to, label, icon: Icon }) => (
          <DropdownMenuItem key={id} asChild className="min-h-11 cursor-pointer gap-3 rounded-xl px-3 font-medium aria-[current=location]:bg-accent/60">
            <Link to={id === 'messenger' || id === 'social' ? sectionHref(id) : to} aria-current={current === id ? 'location' : undefined}>
              <Icon className="size-5" aria-hidden="true" />
              {label}
              {current === id
                ? <Check className="ms-auto size-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                : !!waiting[id] && (
                  <span className="ms-auto rounded-full bg-primary px-2 text-xs leading-5 font-bold text-primary-foreground">
                    {waiting[id] > 99 ? '99+' : waiting[id]}<span className="sr-only">{t(' new')}</span>
                  </span>
                )}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
