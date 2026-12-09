import { Check, Lock, ShieldCheck, Sparkles } from 'lucide-react';

import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import type { ChatSecurityMode } from '@/lib/dm/types';

import { t } from '@/lib/i18n';
const modes = [
  { value: 'automatic', label: t('Automatic'), description: t('Start with enhanced security. Match incoming messages when compatible.'), icon: Sparkles },
  { value: 'enhanced', label: t('Enhanced security on'), description: t('Encrypt messages and hide the sender on the relay.'), icon: ShieldCheck },
  { value: 'basic', label: t('Enhanced security off'), description: t('Text stays encrypted. Relays can see who’s talking and when.'), icon: Lock },
] as const;

function useModePicker(conversationId: string) {
  const { getChatSecurityMode, setChatSecurityMode, getConversation, canEncrypt, canSendBasic } = useDM();
  const { toast } = useToast();
  function choose(mode: ChatSecurityMode) {
    try {
      setChatSecurityMode(conversationId, mode);
      return true;
    } catch {
      toast({ title: t('Could not save the encryption setting on this device'), variant: 'destructive' });
      return false;
    }
  }
  return {
    current: getChatSecurityMode(conversationId), choose, hasTimer: getConversation(conversationId).disappearAfter > 0,
    unavailable: (mode: ChatSecurityMode) => (mode === 'basic' && !canSendBasic) || (mode === 'enhanced' && !canEncrypt),
  };
}

function ModeLabel({ mode, hasTimer }: { mode: typeof modes[number]; hasTimer: boolean }) {
  return <>
    <mode.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    <span className="min-w-0">
      <span className="block font-medium">{mode.label}</span>
      <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
        {mode.description}{hasTimer && mode.value === 'basic' && t(' The disappearing timer won’t apply to new messages.')}
      </span>
    </span>
  </>;
}

/** The name of a chat's encryption setting, as the picker shows it. */
export function EncryptionModeName({ conversationId }: { conversationId: string }) {
  const mode = useDM().getChatSecurityMode(conversationId);
  return <>{modes.find((item) => item.value === mode)?.label ?? t('Automatic')}</>;
}

export function ChatEncryptionDialog({ conversationId, open, onOpenChange }: {
  conversationId: string; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const picker = useModePicker(conversationId);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('Encryption')}</DialogTitle>
          <DialogDescription>{t('Choose how new messages are sent in this chat.')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <fieldset className="space-y-1">
            <legend className="sr-only">{t('Encryption mode')}</legend>
            {modes.map((mode) => (
              <label key={mode.value} className="flex items-start gap-3 rounded-xl px-3 py-3 text-sm has-checked:bg-accent/60 has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:opacity-50">
                <input type="radio" name="chat-encryption" className="sr-only" aria-label={mode.label} checked={picker.current === mode.value}
                  disabled={picker.unavailable(mode.value)}
                  onChange={() => { if (picker.choose(mode.value)) onOpenChange(false); }} />
                <ModeLabel mode={mode} hasTimer={picker.hasTimer} />
                {picker.current === mode.value && <Check className="ms-auto size-4 shrink-0 text-primary" aria-hidden="true" />}
              </label>
            ))}
          </fieldset>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
