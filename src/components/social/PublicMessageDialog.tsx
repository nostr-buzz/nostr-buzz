import { Loader2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';

import { useDiscardPrompt } from '@/components/DiscardPrompt';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useSocialActions } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';

/** A few words to someone in the open (NIP-A4): it reaches their notifications, not their feed. */
export function PublicMessageDialog({ pubkey, onClose }: { pubkey: string; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const actions = useSocialActions();
  const { toast } = useToast();
  const discard = useDiscardPrompt(!!text.trim(), onClose);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await actions.publicMessage([pubkey], text.trim());
      toast({ title: t('Sent') });
      onClose();
    } catch (error) {
      toast({ title: t('Could not send'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      setBusy(false);
    }
  };
  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open && !busy) discard.close(); }}>
        <DialogContent className="sm:max-w-md" onClick={(event) => event.stopPropagation()}>
          <form onSubmit={(event) => void send(event)} className="contents">
            <DialogHeader>
              <DialogTitle>{t('Public message')}</DialogTitle>
              <DialogDescription>{t('Anyone on Nostr can read it.')}</DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-4">
              <p className="flex min-w-0 items-center gap-2"><UserAvatar pubkey={pubkey} className="size-8" /><AuthorName pubkey={pubkey} className="truncate font-semibold" /></p>
              <Textarea value={text} rows={4} maxLength={2000} dir="auto" autoFocus aria-label={t('Message')} placeholder={t('Message')} onChange={(event) => setText(event.target.value)} />
            </DialogBody>
            <DialogFooter><Button type="submit" disabled={!text.trim() || busy}>{busy && <Loader2 className="motion-safe:animate-spin" />}{t('Send')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {discard.prompt}
    </>
  );
}
