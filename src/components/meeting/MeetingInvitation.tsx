import { Check, Copy, Send, Share2 } from 'lucide-react';
import { useRef, useState } from 'react';

import { HiveIcon } from '@/components/brand/HiveIcon';
import { SendToChatDialog } from '@/components/chat/SendToChatDialog';
import { ComposeDialog } from '@/components/social/PostComposer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { t } from '@/lib/i18n';

export function MeetingInvitation({ link, canSend, shareToSocial = false }: { link: string; canSend: boolean; shareToSocial?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [composing, setComposing] = useState(false);
  const [manualCopy, setManualCopy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const selectLink = () => {
    input.current?.focus();
    input.current?.select();
    setManualCopy(true);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setManualCopy(false); }
    catch { selectLink(); }
  };
  const share = async () => {
    try { await navigator.share({ url: link }); }
    catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) selectLink(); }
  };
  return <div className="space-y-2 border-t pt-4">
    <Label htmlFor="invite-link">{t('Invite link')}</Label>
    <Input id="invite-link" ref={input} readOnly dir="ltr" value={link} className="h-11" onFocus={e => e.currentTarget.select()} />
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" type="button" className="h-11" onClick={() => void copy()} aria-label={t('Copy invite link')}>
        {copied ? <Check /> : <Copy />}<span aria-live="polite">{copied ? t('Copied') : t('Copy')}</span>
      </Button>
      {typeof navigator.share === 'function' && <Button variant="outline" type="button" className="h-11" onClick={() => void share()}>
        <Share2 />{t('Share')}
      </Button>}
      {canSend && <Button variant="outline" type="button" className="h-11" onClick={() => setSending(true)}>
        <Send className="rtl:-scale-x-100" />{t('Send in a chat')}
      </Button>}
      {shareToSocial && <Button variant="outline" type="button" className="h-11" onClick={() => setComposing(true)}>
        <HiveIcon aria-hidden="true" />{t('Share to Hive')}
      </Button>}
    </div>
    {manualCopy && <p role="status" className="text-sm text-muted-foreground">{t('Copy the selected link to share it.')}</p>}
    {sending && <SendToChatDialog text={link} onClose={() => setSending(false)} />}
    {composing && <ComposeDialog open initialText={link} onOpenChange={setComposing} />}
  </div>;
}
