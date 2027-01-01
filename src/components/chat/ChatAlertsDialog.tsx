import { Bell, Check } from 'lucide-react';
import { useId } from 'react';

import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useDM } from '@/hooks/useDM';
import type { ChatAlerts } from '@/lib/dm/chatAlerts';
import type { Conversation } from '@/lib/dm/types';
import { t, tf } from '@/lib/i18n';
import { MESSAGE_TONE_NAMES, playMessageSound, TONE_LABELS } from '@/lib/sounds';
import { cn } from '@/lib/utils';

/** One chat's own sound and, in a group, whether only mentions alert. Nobody else sees it. */
export function ChatAlertsDialog({ conversation, open, onOpenChange }: {
  conversation: Conversation;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { chatAlerts, setChatAlerts } = useDM();
  const { settings } = useChatSettings();
  const id = useId();
  const { tone, mentions = false } = chatAlerts(conversation.id);
  const options: { value: ChatAlerts['tone']; label: string }[] = [
    { value: undefined, label: tf('Default ({sound})', { sound: t(TONE_LABELS[settings.messageTone]) }) },
    ...MESSAGE_TONE_NAMES.map((name) => ({ value: name, label: t(TONE_LABELS[name]) })),
    { value: 'none', label: t('No sound') },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent flush className="gap-0 sm:max-w-sm">
        <DialogHeader className="px-6 pt-6 pb-3">
          <Bell className="mb-2 size-8 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <DialogTitle>{t('Alerts')}</DialogTitle>
          <DialogDescription>{t('The sound plays while the app is open. Closed, your device uses its own.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="px-3 pb-3">
          {conversation.isGroup && (
            <div className="mb-2 flex items-center justify-between gap-4 border-b px-3 pt-1 pb-4">
              <label htmlFor={id} className="min-w-0 cursor-pointer">
                <span className="block font-medium">{t('Mentions only')}</span>
                <span className="mt-0.5 block text-sm text-muted-foreground">{t('Quiet unless someone writes your @name.')}</span>
              </label>
              <Switch id={id} checked={mentions} onCheckedChange={(checked) => setChatAlerts(conversation.id, { mentions: checked })} />
            </div>
          )}
          <div role="radiogroup" aria-label={t('Sound')}>
            {options.map(({ value, label }) => {
              const selected = value === tone;
              return (
                <button key={value ?? 'default'} type="button" role="radio" aria-checked={selected}
                  onClick={() => {
                    setChatAlerts(conversation.id, { tone: value });
                    if (value !== 'none') playMessageSound(value ?? settings.messageTone);
                  }}
                  className={cn(
                    'flex w-full items-center justify-between rounded-xl px-3 py-3 text-start font-medium transition-colors hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    selected && 'text-amber-700 dark:text-amber-400',
                  )}>
                  {label}
                  {selected && <Check className="size-5" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
