import { useId, useState } from 'react';

import { AuthorName } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useBlockActions, useIsBlocked } from '@/hooks/useBlockList';
import { useSendReport } from '@/hooks/useReports';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { REASON_LABEL, REPORT_REASONS, type ReportReason } from '@/lib/social/reports';

/** Report a person, or one post of theirs (`eventId`), with a reason. Mounted only while open. */
export function ReportDialog({ pubkey, eventId, onClose }: { pubkey: string; eventId?: string; onClose(): void }) {
  const [reason, setReason] = useState<ReportReason>('spam');
  const [text, setText] = useState('');
  const blocked = useIsBlocked(pubkey);
  const [alsoBlock, setAlsoBlock] = useState(false);
  const { block } = useBlockActions();
  const send = useSendReport();
  const { toast } = useToast();
  const id = useId();

  const submit = () => send.mutate({ pubkey, reason, eventId, text }, {
    onSuccess: () => {
      if (alsoBlock && !blocked) block(pubkey);
      toast({ title: t('Reported') });
      onClose();
    },
    onError: error => toast({ title: t('Could not report'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }),
  });

  return (
    <Dialog open onOpenChange={open => { if (!open && !send.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{eventId ? t('Report post') : t('Report')} <AuthorName pubkey={pubkey} /></DialogTitle>
          <DialogDescription>{t('Reports are public and carry your name.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <RadioGroup value={reason} onValueChange={value => setReason(value as ReportReason)} aria-label={t('Reason')} className="gap-0">
            {REPORT_REASONS.map(option => (
              <Label key={option} htmlFor={`${id}-${option}`} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 text-base font-normal hover:bg-accent/60">
                <RadioGroupItem id={`${id}-${option}`} value={option} />
                {t(REASON_LABEL[option])}
              </Label>
            ))}
          </RadioGroup>
          <Textarea value={text} onChange={event => setText(event.target.value)} maxLength={280} rows={2} dir="auto"
            aria-label={t('Details (optional)')} placeholder={t('Details (optional)')} />
          {!blocked && (
            <Label htmlFor={`${id}-block`} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-base font-normal">
              {t('Also block')}
              <Switch id={`${id}-block`} checked={alsoBlock} onCheckedChange={setAlsoBlock} />
            </Label>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={send.isPending} onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="destructive" disabled={send.isPending} onClick={submit}>{send.isPending ? t('Sending…') : t('Report')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
