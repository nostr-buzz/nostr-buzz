import { UserCheck, UserPlus, Zap } from 'lucide-react';
import { useState } from 'react';

import { ZapDialog } from '@/components/social/ZapDialog';
import { Button } from '@/components/ui/button';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useIsFollowing, useSetFollowing } from '@/hooks/useFollowActions';
import { cn } from '@/lib/utils';
import { canZap } from '@/lib/zap';

import { t } from '@/lib/i18n';
/** Follow / Following. On hover, "Following" offers to unfollow (like X). */
export function FollowButton({ pubkey, className, icon = true }: { pubkey: string; className?: string; icon?: boolean }) {
  const { user } = useCurrentUser();
  const following = useIsFollowing(pubkey);
  const { follow, unfollow, pending } = useSetFollowing();
  if (!user || user.pubkey === pubkey) return null;

  return following ? (
    <Button
      variant="outline"
      className={cn('group rounded-full hover:border-destructive/60 hover:bg-destructive/10 hover:text-destructive', className)}
      onClick={() => unfollow(pubkey)}
      disabled={pending}
      aria-label={t('Following. Tap to unfollow')}
    >
      {icon && <UserCheck className="group-hover:hidden" />}
      <span className="group-hover:hidden">{t('Following')}</span>
      <span className="hidden group-hover:inline">{t('Unfollow')}</span>
    </Button>
  ) : (
    <Button className={cn('rounded-full', className)} disabled={pending} onClick={() => follow(pubkey)}>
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
