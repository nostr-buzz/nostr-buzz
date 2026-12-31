import { Button } from '@/components/ui/button';
import { LiveDot } from '@/components/chat/LiveLocationCard';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useLiveShares, useNow } from '@/hooks/useLiveLocation';
import { locale, t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Says that this device is sharing where it is, with a way to stop. `chat`: only what goes there; without it, what goes to chats that aren't open. */
export function LiveLocationBar({ chat, className }: { chat?: string; className?: string }) {
  const { user } = useCurrentUser();
  const { sendLivePlace, activeConversationId } = useDM();
  const shares = useLiveShares(user?.pubkey).filter((share) => chat ? share.chat === chat : share.chat !== activeConversationId);
  const now = useNow(shares.length > 0);
  if (shares.length === 0) return null;
  const minutes = Math.max(1, Math.ceil((Math.max(...shares.map(({ until }) => until)) - now) / 60));
  return (
    <section aria-label={t('Live location')} className={cn('flex items-center gap-3 bg-sky-50 py-1 dark:bg-sky-950 ps-4 pe-2', className)}>
      <LiveDot />
      <p className="min-w-0 flex-1 truncate text-sm">
        <span className="font-semibold">{t('Sharing live location')}</span>
        <span className="text-muted-foreground tabular-nums"> · {tf('{n} min left', { n: minutes.toLocaleString(locale()) })}</span>
      </p>
      <Button size="sm" variant="ghost" className="h-9 shrink-0 rounded-full px-4 text-destructive hover:text-destructive pointer-coarse:h-11"
        onClick={() => { for (const share of shares) void sendLivePlace(share, undefined, true); }}>
        {t('Stop')}
      </Button>
    </section>
  );
}
