import { Bookmark, Check, ChevronRight, Copy, Download, KeyRound, Lock, LogOut, Moon, Settings, Star, Sun, UserPlus } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ComponentProps, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import AuthDialog from '@/components/auth/AuthDialog';
import { KeyBackupDialog } from '@/components/auth/KeyBackup';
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
import { useAppLock } from '@/hooks/useAppLock';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useKeyBackup } from '@/hooks/useKeyBackup';
import { useLoggedInAccounts } from '@/hooks/useLoggedInAccounts';
import { useLoginActions } from '@/hooks/useLoginActions';
import { useSetupNeeded } from '@/hooks/useSetupStatus';
import { Button } from '@/components/ui/button';
import { SwitchIndicator } from '@/components/ui/switch';
import { useTheme } from '@/hooks/useTheme';
import { useToast } from '@/hooks/useToast';
import { lockNow } from '@/lib/appLock';
import { conversationRoute } from '@/lib/dm/conversation';
import { displayName, shortNpub } from '@/lib/format';
import { isDesktopApp } from '@/lib/desktop';
import { promptInstall, useCanInstall } from '@/lib/install';
import { profilePath } from '@/lib/profilePath';
import { isStandalone } from '@/lib/push/client';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
// Keep the highlight on the focused row while the menu stays open across theme changes.
function AccountMenuItem(props: ComponentProps<typeof DropdownMenuItem>) {
  return <DropdownMenuItem {...props} animateHighlight={false} />;
}

export function AccountMenu({ placement = 'header' }: { placement?: 'header' | 'sidebar-footer' }) {
  const { user, metadata } = useCurrentUser();
  const { otherUsers, setLogin } = useLoggedInAccounts();
  const { logout } = useLoginActions();
  const { resolvedTheme, setTheme } = useTheme();
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const canInstall = useCanInstall();
  const [installed] = useState(() => isStandalone() || isDesktopApp());
  const [installHelp, setInstallHelp] = useState(false);
  const navigate = useNavigate();
  const [authOpen, setAuthOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [starredOpen, setStarredOpen] = useState(false);
  const setupNeeded = useSetupNeeded();
  const backup = useKeyBackup();
  const [backingUp, setBackingUp] = useState(false);
  const appLock = useAppLock().config;

  if (!user) return null;
  const npub = nip19.npubEncode(user.pubkey);

  const name = displayName(user.pubkey, metadata);
  // The readable address when there is one, as people know it (name@site, or just the site).
  const address = metadata?.nip05?.trim().replace(/^_@/, '');
  const dark = resolvedTheme === 'dark';
  const row = 'min-h-10 gap-3 rounded-lg px-2.5 text-[0.9375rem] [&_svg]:size-[1.125rem] [&_svg]:text-muted-foreground';

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(npub);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };
  const inFooter = placement === 'sidebar-footer';

  return (
    <>
      {/* Locking the document while scrolled moves the sticky sidebar and its menu offscreen. */}
      <DropdownMenu modal={!inFooter}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={inFooter ? tf('Open account menu for {name}', { name }) : t('Open menu')}
            className={cn(
              'shrink-0 rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none',
              inFooter ? 'flex w-full min-w-0 items-center gap-3 p-2 text-start hover:bg-accent' : 'grid size-11 place-items-center hover:opacity-90',
            )}
          >
            <UserAvatar pubkey={user.pubkey} className={inFooter ? 'size-10' : 'size-11'} />
            {inFooter && <span className="hidden min-w-0 truncate font-bold xl:block" dir="auto">{name}</span>}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={inFooter ? 'top' : 'bottom'}
          align={inFooter ? 'start' : 'end'}
          collisionPadding={8}
          className="w-72 max-w-[calc(100vw-1rem)] rounded-2xl p-2 shadow-xl"
        >
          {/* Who is signed in. The card opens the profile; the button beside it copies the public id. */}
          <div className="flex items-center gap-1 rounded-xl bg-muted/60 p-1">
            <AccountMenuItem onSelect={() => navigate(profilePath(user.pubkey))} aria-label={tf('View profile of {name}', { name })}
              className="min-w-0 flex-1 gap-3 rounded-lg p-2">
              <UserAvatar pubkey={user.pubkey} className="size-11" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-start font-semibold" dir="auto">{name}</span>
                <span className="block truncate text-xs text-muted-foreground" dir="ltr">{address || shortNpub(user.pubkey)}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </AccountMenuItem>
            <AccountMenuItem aria-label={copied ? t('Copied') : t('Copy public id')} title={t('Copy public id (npub)')}
              onSelect={(event) => { event.preventDefault(); void copyId(); }}
              className="size-10 shrink-0 justify-center rounded-lg p-0 [&_svg]:size-[1.125rem]">
              {copied ? <Check className="text-emerald-600 dark:text-emerald-400" /> : <Copy className="text-muted-foreground" />}
            </AccountMenuItem>
          </div>

          <div className="mt-1.5">
            <AccountMenuItem className={row} onSelect={() => navigate(conversationRoute(user.pubkey))}>
              <Bookmark /> {t('Saved messages')}
            </AccountMenuItem>
            <AccountMenuItem className={row} onSelect={() => setStarredOpen(true)}>
              <Star /> {t('Starred messages')}
            </AccountMenuItem>
            <AccountMenuItem className={row} onSelect={() => navigate('/settings')}>
              <Settings /> <span className="flex-1">{t('Settings')}</span>
              {/* The inbox or push is off: Settings turns them on. */}
              {setupNeeded && <span className="size-2 rounded-full bg-amber-500" role="img" aria-label={t('Needs setup')} />}
            </AccountMenuItem>
            {appLock && (
              <AccountMenuItem className={row} onSelect={lockNow}>
                <Lock /> {t('Lock now')}
              </AccountMenuItem>
            )}
            {backup.nsec && (
              <AccountMenuItem className={row} onSelect={() => setBackingUp(true)}>
                <KeyRound /> <span className="flex-1">{t('Back up key')}</span>
                {backup.needed && <span className="size-2 rounded-full bg-amber-500" role="img" aria-label={t('Not backed up yet')} />}
              </AccountMenuItem>
            )}
            {/* Stays open, so the change is seen before the menu goes away. */}
            <AccountMenuItem className={row} role="menuitemcheckbox" aria-label={t('Dark mode')} aria-checked={dark}
              onSelect={(event) => { event.preventDefault(); setTheme(dark ? 'light' : 'dark'); }}>
              {dark ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
              <span className="flex-1">{dark ? t('Dark mode') : t('Light mode')}</span>
              <SwitchIndicator checked={dark} />
            </AccountMenuItem>
            {!installed && (
              <AccountMenuItem className={row} onSelect={() => (canInstall ? void promptInstall() : setInstallHelp(true))}>
                <Download /> {t('Install app')}
              </AccountMenuItem>
            )}
          </div>

          <DropdownMenuSeparator className="my-1.5" />
          {otherUsers.length > 0 && (
            <DropdownMenuLabel className="px-2.5 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">{t('Switch account')}</DropdownMenuLabel>
          )}
          {otherUsers.map((account) => (
            <AccountMenuItem key={account.id} className={cn(row, 'min-h-12')} onSelect={() => setLogin(account.id)}>
              <UserAvatar pubkey={account.pubkey} className="size-8" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-start" dir="auto">{displayName(account.pubkey, account.metadata)}</span>
                <span className="block truncate text-xs text-muted-foreground" dir="ltr">{shortNpub(account.pubkey)}</span>
              </span>
            </AccountMenuItem>
          ))}
          <AccountMenuItem className={row} onSelect={() => setAuthOpen(true)}>
            <UserPlus /> {t('Add account')}
          </AccountMenuItem>
          <AccountMenuItem variant="destructive" className={cn(row, '[&_svg]:!text-destructive')} onSelect={() => setConfirmLogout(true)}>
            <LogOut /> {t('Log out')}
          </AccountMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AuthDialog isOpen={authOpen} onClose={() => setAuthOpen(false)} />
      <InstallHelpDialog open={installHelp} onOpenChange={setInstallHelp} />
      <StarredDialog open={starredOpen} onOpenChange={setStarredOpen} />
      <KeyBackupDialog open={backingUp} onOpenChange={setBackingUp} />

      <AlertDialog open={confirmLogout} onOpenChange={setConfirmLogout}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Log out of nostr.buzz?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>
              {t('Back up your secret key (nsec) first.')}
            </AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            {backup.needed && (
              <Button variant="outline" onClick={() => { setConfirmLogout(false); setBackingUp(true); }}>
                <KeyRound /> {t('Back up key')}
              </Button>
            )}
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                void logout();
                navigate('/');
              }}
            >
              {t('Log out')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
