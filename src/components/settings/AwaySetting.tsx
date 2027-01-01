import { useId, useState } from 'react';

import { ScheduleDialog } from '@/components/ScheduleDialog';
import { SettingInline } from '@/components/settings/SettingInline';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNow } from '@/hooks/useLiveLocation';
import { isAway, MAX_AWAY_TEXT } from '@/lib/dm/away';
import { t } from '@/lib/i18n';
import { formatPostTime } from '@/lib/social/postQueue';

/** Turns the away message on, with its words and when it ends. */
export function AwaySetting() {
  const me = useCurrentUser().user?.pubkey;
  const { settings, updateSettings } = useChatSettings();
  const now = useNow(settings.awaySince > 0);
  const [picking, setPicking] = useState(false);
  const id = useId();
  const on = isAway(settings, me, now);
  return (
    <>
      <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
        <label htmlFor={id} className="min-w-0 cursor-pointer">
          <span className="block font-medium">{t("I'm away")}</span>
          <span className="mt-0.5 block text-sm text-muted-foreground">{t('Answers each person once. Strangers and groups get nothing.')}</span>
        </label>
        <Switch id={id} checked={on} onCheckedChange={(checked) => updateSettings({ awaySince: checked ? Math.floor(Date.now() / 1000) : 0, awayFor: checked ? me ?? '' : '', awayUntil: 0 })} />
      </div>
      <div className="space-y-2 border-b px-4 py-3.5">
        <label htmlFor={`${id}-text`} className="block font-medium">{t('Message')}</label>
        <Textarea id={`${id}-text`} value={settings.awayText} onChange={(event) => updateSettings({ awayText: event.target.value })}
          maxLength={MAX_AWAY_TEXT} dir="auto" placeholder={t("I'm away right now. I'll answer when I'm back.")} className="max-h-48 min-h-20" />
      </div>
      {on && (
        <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
          <SettingInline label={t('Until')} description={settings.awayUntil ? formatPostTime(settings.awayUntil * 1000) : t('Until you turn it off')} />
          <Button variant="outline" size="sm" className="shrink-0 rounded-full pointer-coarse:h-11" onClick={() => setPicking(true)}>{t('Change')}</Button>
        </div>
      )}
      <p className="px-4 py-3.5 text-sm text-muted-foreground">{t('Keep nostr.buzz open on one of your devices: it sends the answers.')}</p>
      {picking && <ScheduleDialog title={t('Until')} description={t('Then it turns off by itself.')} value={settings.awayUntil ? settings.awayUntil * 1000 : undefined} clearLabel={t('Until you turn it off')}
        onOpenChange={setPicking} onChange={(at) => updateSettings({ awayUntil: at === undefined ? 0 : Math.floor(at / 1000) })} />}
    </>
  );
}
