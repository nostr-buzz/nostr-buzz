import { Check, ChevronDown, MessageCircle, Newspaper, Wallet } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { Logo } from '@/components/brand/Brand';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

/** The logo opens a menu to switch between the messenger and the social feed. */
type App = 'messenger' | 'social' | 'wallet';

export function AppSwitcher({ current, className }: { current?: App; className?: string }) {
  const navigate = useNavigate();
  const item = (key: App, to: string, icon: React.ReactNode, title: string, hint: string) => (
    <DropdownMenuItem onSelect={() => navigate(to)} className="gap-3 py-2.5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-amber-400/20 text-amber-700 dark:text-amber-300">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      {current === key && <Check className="text-amber-600 dark:text-amber-400" aria-label="Current" />}
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Switch between Messenger, Social and Wallet"
          className={cn(
            'flex items-center gap-1 rounded-lg px-1 py-0.5 transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            className,
          )}
        >
          <Logo markClassName="size-7" />
          <ChevronDown className="size-4 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64 p-1.5">
        {item('messenger', '/', <MessageCircle className="size-5" />, 'Messenger', 'Private, encrypted chats')}
        {item('social', '/social', <Newspaper className="size-5" />, 'Social', 'Posts from people you follow')}
        {item('wallet', '/wallet', <Wallet className="size-5" />, 'Wallet', 'Send, receive and zap with Lightning')}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
