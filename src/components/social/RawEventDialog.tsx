import type { NostrEvent } from '@nostrify/nostrify';
import { Check, Copy } from 'lucide-react';
import { nip19, verifyEvent } from 'nostr-tools';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';

/** An event as it was signed, for the curious and for finding faults. */
export function RawEventDialog({ event, onClose }: { event: NostrEvent; onClose: () => void }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState<'json' | 'id'>();
  const { id, pubkey, created_at, kind, tags, content, sig } = event;
  // Only what is signed: the app hangs notes of its own on events.
  const signed = { id, pubkey, created_at, kind, tags, content, sig };
  const text = JSON.stringify(signed, null, 2);
  const [valid] = useState(() => verifyEvent(signed));
  const copy = (what: 'json' | 'id', value: string) => void navigator.clipboard.writeText(value).then(() => {
    setCopied(what);
    window.setTimeout(() => setCopied(undefined), 1500);
  }, () => toast({ title: t('Could not copy'), variant: 'destructive' }));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Source')}</DialogTitle>
          <DialogDescription>{tf('Kind {kind}', { kind })} · {valid ? t('Signature is valid') : t('Signature is not valid')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ScrollArea asChild axis="x">
            <pre dir="ltr" className="rounded-xl border bg-muted/40 p-3 text-[13px] leading-relaxed whitespace-pre-wrap wrap-anywhere"><code>{text}</code></pre>
          </ScrollArea>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => copy('id', nip19.neventEncode({ id, author: pubkey, kind }))}>{copied === 'id' ? <Check /> : <Copy />} {t('Copy address')}</Button>
          <Button type="button" onClick={() => copy('json', text)}>{copied === 'json' ? <Check /> : <Copy />} {t('Copy JSON')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
