import { ArrowLeft, Lock } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ForgotPin, PinEntry } from '@/components/AppLock';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useAppLock } from '@/hooks/useAppLock';
import { useDM } from '@/hooks/useDM';
import { useHoldChats } from '@/hooks/useChatLock';
import { checkBiometrics, tryPin } from '@/lib/appLock';
import { openChats } from '@/lib/chatLock';
import { t } from '@/lib/i18n';

/** Opens the locked chats with the PIN, face or fingerprint. */
function OpenWithPin({ onForgot, onOpen }: { onForgot: () => void; onOpen?: () => void }) {
  const { pin } = useAppLock();
  if (!pin) return null;
  const opened = (right: boolean) => {
    if (right) {
      openChats();
      onOpen?.();
    }
    return right;
  };
  return <PinEntry compact config={pin} onPin={async (value) => opened(await tryPin(value))} onBiometrics={async () => opened(await checkBiometrics())} onForgot={onForgot} />;
}

/** Stands in for a locked chat until it is opened. It doesn't say whose chat it is. */
export function LockedChatGate({ conversationId, children }: { conversationId: string; children: ReactNode }) {
  const { isChatLocked, isChatHidden } = useDM();
  const hidden = isChatHidden(conversationId);
  useHoldChats(isChatLocked(conversationId) && !hidden);
  const navigate = useNavigate();
  const titleId = useId();
  const [forgot, setForgot] = useState(false);
  if (!hidden) return children;
  return (
    <ScrollArea asChild className="chat-wallpaper flex-1">
      <section aria-labelledby={titleId} className="flex h-full flex-col">
        <Button variant="ghost" size="icon" className="m-2 size-11 shrink-0 rounded-full bg-background/80 md:hidden" aria-label={t('Back to chats')} onClick={() => navigate('/')}>
          <ArrowLeft className="rtl:-scale-x-100" />
        </Button>
        <div className="m-auto flex w-full max-w-sm flex-col items-center rounded-3xl bg-background px-6 py-8">
          {forgot ? <ForgotPin titleId={titleId} onBack={() => setForgot(false)} /> : (
            <>
              <Lock aria-hidden="true" className="mb-3 size-8 text-amber-700 dark:text-amber-400" />
              <h1 id={titleId} className="mb-5 font-display text-xl font-bold">{t('This chat is locked')}</h1>
              <OpenWithPin onForgot={() => setForgot(true)} />
            </>
          )}
        </div>
      </section>
    </ScrollArea>
  );
}

/** Asks for the PIN before the list of locked chats. */
export function OpenLockedChatsDialog({ onClose, onOpen }: { onClose: () => void; onOpen: () => void }) {
  const [forgot, setForgot] = useState(false);
  const titleId = useId();
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{forgot ? t('Locked chats') : t('Enter your PIN')}</DialogTitle></DialogHeader>
        <DialogBody className="flex flex-col items-center pt-2 pb-6">
          {forgot ? <ForgotPin titleId={titleId} onBack={() => setForgot(false)} /> : <OpenWithPin onForgot={() => setForgot(true)} onOpen={onOpen} />}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
