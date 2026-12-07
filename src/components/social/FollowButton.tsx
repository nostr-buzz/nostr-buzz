import { UserCheck, UserPlus, Zap } from 'lucide-react';
import { useState } from 'react';

import { ZapDialog } from '@/components/social/ZapDialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useIsFollowing, useSetFollowing } from '@/hooks/useFollowActions';
import { displayName } from '@/lib/format';
import { cn } from '@/lib/utils';
import { canZap } from '@/lib/zap';

import { t } from '@/lib/i18n';
/**
 * Follow / Following. With a mouse, hovering "Following" offers to unfollow (like X). On a
 * touch screen there is no hover, so a tap asks first instead of unfollowing at once.
 */
export function FollowButton({ pubkey, className, icon = true }: { pubkey: string; className?: string; icon?: boolean }) {
  const { user } = useCurrentUser();
  const author = useAuthor(pubkey);
  const following = useIsFollowing(pubkey);
  const { follow, unfollow, pending } = useSetFollowing();
  const [confirm, setConfirm] = useState(false);
  if (!user || user.pubkey === pubkey) return null;

  return following ? (
    <>
      <Button
        variant="outline"
        className={cn('group rounded-full pointer-coarse:h-11 hover:border-destructive/60 hover:bg-destructive/10 hover:text-destructive', className)}
        onClick={() => {
          if (window.matchMedia?.('(hover: none)').matches) setConfirm(true);
          else unfollow(pubkey);
        }}
        disabled={pending}
        aria-label={t('Following. Tap to unfollow')}
      >
        {icon && <UserCheck className="group-hover:hidden" />}
        <span className="group-hover:hidden">{t('Following')}</span>
        <span className="hidden group-hover:inline">{t('Unfollow')}</span>
      </Button>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Unfollow')}{' '}<span dir="auto">{displayName(pubkey, author.data?.metadata)}</span>?</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => unfollow(pubkey)}>{t('Unfollow')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  ) : (
    <Button className={cn('rounded-full pointer-coarse:h-11', className)} disabled={pending} onClick={() => follow(pubkey)}>
      {icon && <UserPlus />} {t('Follow')}
    </Button>
  );
}

/** ⚡ Zap button, shown only when the person has a Lightning address. */
export function ZapButton({ pubkey, className, label = t('Zap') }: { pubkey: string; className?: string; label?: string }) {
  const { user } = useCurrentUser();
  const author = useAuthor(pubkey);
  const [open, setOpen] = useState(false);
  if (!user || user.pubkey === pubkey || !canZap(author.data?.metadata)) return null;

  return (
    <>
      <Button variant="outline" className={cn('rounded-full', className)} onClick={() => setOpen(true)}>
        <Zap className="fill-amber-400 text-amber-500" /> {label}
      </Button>
      <ZapDialog pubkey={pubkey} open={open} onOpenChange={setOpen} />
    </>
  );
}
