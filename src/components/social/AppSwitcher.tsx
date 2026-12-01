import { Check, ChevronDown, MessageCircle, Newspaper, Wallet } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { Logo } from '@/components/brand/Brand';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

/** The logo opens a menu to switch between the messenger, the social feed and the wallet. */
type App = 'messenger' | 'social' | 'wallet';

/**
 * `collapsible`: in a sidebar that shrinks to icons below the xl breakpoint, show only the bee
 * there and the full logo when the sidebar is wide.
 */
export function AppSwitcher({ current, className, collapsible = false }: { current?: App; className?: string; collapsible?: boolean }) {
  const navigate = useNavigate();
  const item = (key: App, to: string, icon: React.ReactNode, title: string, hint: string) => (
    <DropdownMenuItem onSelect={() => navigate(to)} className="gap-3 py-2 whitespace-nowrap">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-400/20 text-amber-700 dark:text-amber-300">{icon}</span>
      <span className="w-22 shrink-0 font-semibold">{title}</span>
      <span className="flex-1 text-xs text-muted-foreground">{hint}</span>
      {current === key ? <Check className="text-amber-600 dark:text-amber-400" aria-label="Current" /> : <span className="size-4" aria-hidden="true" />}
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Switch between Messenger, Social and Wallet"
          className={cn(
            'flex items-center gap-1 rounded-lg px-1 py-0.5 transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            className,
          )}
        >
          <Logo markClassName="size-7" wordmarkClassName={collapsible ? 'hidden xl:inline' : undefined} />
          <ChevronDown className={cn('size-4 text-muted-foreground', collapsible && 'hidden xl:block')} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-64 p-1.5">
        {item('messenger', '/', <MessageCircle className="size-[18px]" />, 'Messenger', 'Private chats')}
        {item('social', '/social', <Newspaper className="size-[18px]" />, 'Social', 'Posts and people')}
        {item('wallet', '/wallet', <Wallet className="size-[18px]" />, 'Wallet', 'Sats and zaps')}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
