import { type ReactNode, useState } from 'react';

import { PinFlow } from '@/components/settings/AppLockSetting';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { useAppLock, useBiometricsAvailable } from '@/hooks/useAppLock';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { setChatLocked } from '@/lib/chatLock';
import { t } from '@/lib/i18n';

/**
 * Locks a chat, choosing a PIN first when this device has none. Render `dialog` somewhere that
 * stays while it is open.
 */
export function useLockChat(): { lock: (conversationId: string) => void; dialog: ReactNode } {
  const { user } = useCurrentUser();
  const { pin } = useAppLock();
  const { toast } = useToast();
  const canBiometrics = useBiometricsAvailable();
  const [asked, setAsked] = useState<string>();

  const finish = (conversationId: string) => {
    if (!user) return;
    setChatLocked(user.pubkey, conversationId, true);
    toast({ title: t('Chat locked'), description: t('Find it under Locked chats.') });
  };
  return {
    lock: (conversationId) => (pin ? finish(conversationId) : setAsked(conversationId)),
    dialog: asked !== undefined && (
      <Dialog open onOpenChange={(open) => {
        if (open) return;
        // Closed at the face or fingerprint question: the PIN is already set.
        if (pin) finish(asked);
        setAsked(undefined);
      }}>
        <DialogContent className="sm:max-w-sm">
          <PinFlow mode="chats" canBiometrics={canBiometrics} onDone={() => { finish(asked); setAsked(undefined); }} />
        </DialogContent>
      </Dialog>
    ),
  };
}
