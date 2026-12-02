import { Bookmark, Download, LogOut, Moon, Settings, Star, UserIcon, UserPlus } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import AuthDialog from '@/components/auth/AuthDialog';
import { InstallHelpDialog } from '@/components/InstallHelpDialog';
import { StarredDialog } from '@/components/chat/StarredDialog';
import { UserAvatar } from '@/components/chat/UserAvatar';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLoggedInAccounts } from '@/hooks/useLoggedInAccounts';
import { useLoginActions } from '@/hooks/useLoginActions';
import { useTheme } from '@/hooks/useTheme';
import { conversationRoute } from '@/lib/dm/conversation';
import { displayName, shortNpub } from '@/lib/format';
import { promptInstall, useCanInstall } from '@/lib/install';
import { isStandalone } from '@/lib/push/client';
import { cn } from '@/lib/utils';

export function AccountMenu({ placement = 'header' }: { placement?: 'header' | 'sidebar-footer' }) {
  const { user, metadata } = useCurrentUser();
  const { otherUsers, setLogin } = useLoggedInAccounts();
  const { logout } = useLoginActions();
  const { setTheme } = useTheme();
  const canInstall = useCanInstall();
  const [installed] = useState(isStandalone);
  const [installHelp, setInstallHelp] = useState(false);
  const navigate = useNavigate();
  const [authOpen, setAuthOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [starredOpen, setStarredOpen] = useState(false);

  if (!user) return null;
  const npub = nip19.npubEncode(user.pubkey);

  const name = displayName(user.pubkey, metadata);
  const inFooter = placement === 'sidebar-footer';

  return (
    <>
      {/* Locking the document while scrolled moves the sticky sidebar and its menu offscreen. */}
      <DropdownMenu modal={!inFooter}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={inFooter ? `Open account menu for ${name}` : 'Open menu'}
            className={cn(
              'shrink-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none',
              inFooter ? 'flex w-full min-w-0 items-center gap-3 rounded-md p-2 text-start hover:bg-accent' : 'rounded-[50%] transition-transform hover:scale-105',
            )}
          >
            <UserAvatar pubkey={user.pubkey} className="size-10" />
            {inFooter && <span className="hidden min-w-0 truncate font-bold xl:block" dir="auto">{name}</span>}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={inFooter ? 'top' : 'bottom'}
          align={inFooter ? 'start' : 'end'}
          collisionPadding={8}
          className="w-64 p-1.5"
        >
          <DropdownMenuLabel className="flex items-center gap-3 py-2">
            <UserAvatar pubkey={user.pubkey} className="size-10" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold" dir="auto">
                {name}
              </span>
              <span className="block truncate text-xs font-normal text-muted-foreground">{shortNpub(user.pubkey)}</span>
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => navigate(`/${npub}`)}>
            <UserIcon /> My profile
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => navigate(conversationRoute(user.pubkey))}>
            <Bookmark /> Saved messages
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setStarredOpen(true)}>
            <Star /> Starred messages
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => navigate('/settings')}>
            <Settings /> Settings
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => setTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark')}
          >
            <Moon /> Toggle dark mode
          </DropdownMenuItem>
          {!installed && (
            <DropdownMenuItem onSelect={() => (canInstall ? void promptInstall() : setInstallHelp(true))}>
              <Download /> Install app
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          {otherUsers.map((account) => (
            <DropdownMenuItem key={account.id} onSelect={() => setLogin(account.id)}>
              <UserAvatar pubkey={account.pubkey} className="size-6" />
              <span className="truncate">Switch to {displayName(account.pubkey, account.metadata)}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={() => setAuthOpen(true)}>
            <UserPlus /> Add account
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmLogout(true)}>
            <LogOut /> Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AuthDialog isOpen={authOpen} onClose={() => setAuthOpen(false)} />
      <InstallHelpDialog open={installHelp} onOpenChange={setInstallHelp} />
      <StarredDialog open={starredOpen} onOpenChange={setStarredOpen} />

      <AlertDialog open={confirmLogout} onOpenChange={setConfirmLogout}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Log out of nostr.buzz?</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>
              Back up your secret key (nsec) first.
            </AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                void logout();
                navigate('/');
              }}
            >
              Log out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
