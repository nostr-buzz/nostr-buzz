import { Check, ChevronDown, MessageCircle, Newspaper, Settings, Video, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Logo } from '@/components/brand/Brand';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { meetingsEnabled } from '@/lib/meetings/enabled';

const destinations = [
  { id: 'messenger', to: '/', label: 'Messenger', icon: MessageCircle },
  { id: 'social', to: '/social', label: 'Social', icon: Newspaper },
  { id: 'meeting', to: '/meeting', label: 'Meeting', icon: Video },
  { id: 'wallet', to: '/wallet', label: 'Wallet', icon: Wallet },
  { id: 'settings', to: '/settings', label: 'Settings', icon: Settings },
] as const;
type App = typeof destinations[number]['id'];

/**
 * `collapsible`: in a sidebar that shrinks to icons below the xl breakpoint, show only the bee
 * there and the full logo when the sidebar is wide.
 */
export function AppSwitcher({ current, className, collapsible = false }: { current?: App; className?: string; collapsible?: boolean }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Switch section"
          title="Switch section"
          className={cn(
            'group flex min-h-11 shrink-0 items-center gap-1 rounded-xl px-2 hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[state=open]:bg-accent motion-safe:transition-colors',
            className,
          )}
        >
          <Logo markClassName="size-7" wordmarkClassName={collapsible ? 'hidden xl:inline' : undefined} />
          <ChevronDown aria-hidden="true" className={cn('size-4 text-muted-foreground group-data-[state=open]:rotate-180 motion-safe:transition-transform', collapsible && 'hidden xl:block')} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={8} className="w-56 rounded-2xl p-1.5 motion-reduce:animate-none">
        {destinations.filter(({ id }) => id !== 'meeting' || meetingsEnabled).map(({ id, to, label, icon: Icon }) => (
          <DropdownMenuItem key={id} asChild className="min-h-11 cursor-pointer gap-3 rounded-xl px-3 font-medium aria-[current=location]:bg-accent/60">
            <Link to={to} aria-current={current === id ? 'location' : undefined}>
              <Icon className="size-5" aria-hidden="true" />
              {label}
              {current === id && <Check className="ms-auto size-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
