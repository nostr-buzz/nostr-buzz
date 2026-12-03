import { Inbox } from 'lucide-react';
import { useState } from 'react';

import { SetupPrompt } from '@/components/chat/SetupPrompt';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDMRelayInfo, usePublishInboxRelays } from '@/hooks/useDMRelays';
import { useToast } from '@/hooks/useToast';
import { DEFAULT_INBOX_RELAYS } from '@/lib/dm/relays';

import { t } from '@/lib/i18n';
/** Nudges users without a kind 10050 list to publish one, so others can reach them. */
export function InboxSetupBanner() {
  const { user } = useCurrentUser();
  const info = useDMRelayInfo(user?.pubkey);
  const publish = usePublishInboxRelays();
  const { toast } = useToast();
  const [dismissed, setDismissed] = useState(false);

  if (!user || dismissed || !info.isSuccess || info.data.inbox.length > 0) return null;

  const enable = () => {
    publish.mutate(DEFAULT_INBOX_RELAYS, {
      onSuccess: () => toast({ title: t('Inbox is on 🐝') }),
      onError: (error) => toast({ title: t('Could not publish inbox'), description: error.message, variant: 'destructive' }),
    });
  };

  return (
    <SetupPrompt
      icon={<Inbox className="size-5" />}
      title={t('Turn on your inbox')}
      text={t('So others can message you.')}
      action={{ label: publish.isPending ? t('Enabling…') : t('Enable'), onClick: enable, disabled: publish.isPending }}
      dismiss={{ label: t('Later'), onClick: () => setDismissed(true) }}
    />
  );
}
