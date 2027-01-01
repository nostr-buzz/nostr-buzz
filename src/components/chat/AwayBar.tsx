import { Moon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNow } from '@/hooks/useLiveLocation';
import { isAway } from '@/lib/dm/away';
import { t, tf } from '@/lib/i18n';
import { formatPostTime } from '@/lib/social/postQueue';

/** Reminds the user that people get their away message, with a way to end it. */
export function AwayBar() {
  const me = useCurrentUser().user?.pubkey;
  const { settings, updateSettings } = useChatSettings();
  const now = useNow(settings.awaySince > 0);
  if (!isAway(settings, me, now)) return null;
  return (
    <section aria-label={t('Away message')} className="mx-3 mb-2 flex items-center gap-3 rounded-2xl bg-muted py-1 ps-4 pe-2">
      <Moon aria-hidden="true" className="size-4 shrink-0" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">{t("You're away")}</p>
        {settings.awayUntil > 0 && <p className="text-muted-foreground">{tf('Until {time}', { time: formatPostTime(settings.awayUntil * 1000) })}</p>}
      </div>
      <Button size="sm" variant="ghost" className="h-9 shrink-0 rounded-full px-4 pointer-coarse:h-11" onClick={() => updateSettings({ awaySince: 0, awayUntil: 0 })}>{t("I'm back")}</Button>
    </section>
  );
}
