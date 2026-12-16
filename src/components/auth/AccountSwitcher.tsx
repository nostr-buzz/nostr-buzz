import { ChevronDown, KeyRound, LogOut, UserIcon, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { nip19 } from 'nostr-tools';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx';
import { KeyBackupDialog } from '@/components/auth/KeyBackup';
import { BlobAvatarImage } from '@/components/media/BlobMedia';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback } from '@/components/ui/avatar.tsx';
import { Skeleton } from '@/components/ui/skeleton.tsx';
import { useKeyBackup } from '@/hooks/useKeyBackup';
import { useLoggedInAccounts, type Account } from '@/hooks/useLoggedInAccounts';

import { displayName } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
interface AccountSwitcherProps {
  onAddAccountClick: () => void;
}

export function AccountSwitcher({ onAddAccountClick }: AccountSwitcherProps) {
  const { currentUser, otherUsers, isLoading, setLogin, removeLogin } = useLoggedInAccounts();
  const backup = useKeyBackup();
  // Logging out of a key that was never backed up loses the account: ask first, as Settings does.
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  if (!currentUser) return null;

  const getDisplayName = (account: Account): string => {
    return displayName(account.pubkey, account.metadata);
  }

  // While the metadata query is in-flight and we don't yet have a name,
  // we don't want to flash a generated animal name / its first letter.
  const isCurrentUserPending = isLoading && !currentUser.metadata.name && !currentUser.metadata.display_name;

  return (
    <>
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={tf('Open account menu for {name}', { name: getDisplayName(currentUser) })}
          className='flex size-11 items-center justify-center md:w-auto md:gap-2 md:p-1 md:pe-2.5 rounded-full hover:bg-accent transition-all text-foreground'>
          <Avatar className='size-11 md:size-8'>
            <BlobAvatarImage
              src={currentUser.metadata.picture}
              alt={isCurrentUserPending ? '' : getDisplayName(currentUser)}
            />
            <AvatarFallback>
              {isCurrentUserPending ? (
                <Skeleton className='size-full rounded-full' />
              ) : (
                getDisplayName(currentUser).charAt(0)
              )}
            </AvatarFallback>
          </Avatar>
          <ChevronDown className='hidden size-4 text-muted-foreground md:block' />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className='w-56 p-2 animate-scale-in'>
        <DropdownMenuItem asChild className='flex items-center gap-2 cursor-pointer p-2 rounded-md'>
          <Link to={`/${nip19.npubEncode(currentUser.pubkey)}`} aria-label={tf('View profile of {name}', { name: getDisplayName(currentUser) })}>
            <Avatar className='w-8 h-8'>
              <BlobAvatarImage
                src={currentUser.metadata.picture}
                alt={isCurrentUserPending ? '' : getDisplayName(currentUser)}
              />
              <AvatarFallback>
                {isCurrentUserPending ? (
                  <Skeleton className='size-full rounded-full' />
                ) : (
                  getDisplayName(currentUser)?.charAt(0) || <UserIcon />
                )}
              </AvatarFallback>
            </Avatar>
            <div className='flex-1 truncate'>
              {isCurrentUserPending ? (
                <Skeleton className='h-4 w-24' />
              ) : (
                <p className='text-sm font-medium'>{getDisplayName(currentUser)}</p>
              )}
            </div>
          </Link>
        </DropdownMenuItem>
        {otherUsers.map((user) => {
          const isPending = isLoading && !user.metadata.name && !user.metadata.display_name;
          return (
            <DropdownMenuItem
              key={user.id}
              aria-label={getDisplayName(user)}
              onClick={() => setLogin(user.id)}
              className='flex items-center gap-2 cursor-pointer p-2 rounded-md'
            >
              <Avatar className='w-8 h-8'>
                <BlobAvatarImage
                  src={user.metadata.picture}
                  alt={isPending ? '' : getDisplayName(user)}
                />
                <AvatarFallback>
                  {isPending ? (
                    <Skeleton className='size-full rounded-full' />
                  ) : (
                    getDisplayName(user)?.charAt(0) || <UserIcon />
                  )}
                </AvatarFallback>
              </Avatar>
              <div className='flex-1 truncate'>
                {isPending ? (
                  <Skeleton className='h-4 w-24' />
                ) : (
                  <p className='text-sm font-medium'>{getDisplayName(user)}</p>
                )}
              </div>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={onAddAccountClick}
          className='flex items-center gap-2 cursor-pointer p-2 rounded-md'
        >
          <UserPlus className='w-4 h-4' />
          <span>{t('Add another account')}</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => setConfirmLogout(true)}
          className='flex items-center gap-2 cursor-pointer p-2 rounded-md text-destructive'
        >
          <LogOut className='w-4 h-4' />
          <span>{t('Log out')}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <KeyBackupDialog open={backingUp} onOpenChange={setBackingUp} />
    <AlertDialog open={confirmLogout} onOpenChange={setConfirmLogout}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Log out of nostr.buzz?')}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>
          <AlertDialogDescription>{t('Back up your secret key (nsec) first.')}</AlertDialogDescription>
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          {backup.needed && (
            <Button variant="outline" onClick={() => { setConfirmLogout(false); setBackingUp(true); }}>
              <KeyRound /> {t('Back up key')}
            </Button>
          )}
          <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => removeLogin(currentUser.id)}>
            {t('Log out')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}
