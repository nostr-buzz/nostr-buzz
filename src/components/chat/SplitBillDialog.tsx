import { ScrollArea } from '@/components/ui/scroll-area';
import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SatsInput } from '@/components/wallet/SatsInput';
import { wholeSats } from '@/lib/wallet/amount';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useAuthor } from '@/hooks/useAuthor';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { billSplitText, MAX_SPLIT_MEMBERS } from '@/lib/dm/billSplit';
import type { Conversation } from '@/lib/dm/types';
import { t, tf } from '@/lib/i18n';
import { lnurlOf } from '@/lib/zap';

/** Ask everyone in a group for their share of a bill, paid to the user's lightning address. */
export function SplitBillDialog({ conversation, onClose }: { conversation: Conversation; onClose(): void }) {
  const { user } = useCurrentUser();
  const me = user?.pubkey ?? '';
  const author = useAuthor(me);
  const { sendText } = useDM();
  const everyone = useMemo(
    () => (conversation.group?.members ?? conversation.participants).filter((pubkey) => pubkey !== me).slice(0, MAX_SPLIT_MEMBERS),
    [conversation.group?.members, conversation.participants, me],
  );
  /** People taken out of the split; everyone else in the group pays. */
  const [left, setLeft] = useState<ReadonlySet<string>>(() => new Set());
  const [includeMe, setIncludeMe] = useState(true);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const amountId = useId();
  const noteId = useId();
  const meId = useId();

  const total = wholeSats(amount, 9_999_999_999);
  const members = everyone.filter((pubkey) => !left.has(pubkey));
  const people = members.length + (includeMe ? 1 : 0);
  const share = people > 0 ? Math.ceil(total / people) : 0;
  const hasAddress = !!lnurlOf(author.data?.metadata);
  const valid = share >= 1 && members.length > 0 && hasAddress;

  const toggle = (pubkey: string, on: boolean) => {
    const next = new Set(left);
    if (on) next.delete(pubkey); else next.add(pubkey);
    setLeft(next);
  };

  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    setError('');
    try {
      await sendText(conversation.id, billSplitText({ share, total, members, note }));
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Couldn\'t send it'));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Split bill')}</DialogTitle>
          <DialogDescription>{t('Each person pays their share to your lightning address.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {!hasAddress && !author.isLoading && (
            <p role="alert" className="rounded-lg bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
              {t('Add a lightning address to your profile first.')}{' '}
              <Link to="/settings" className="font-semibold underline underline-offset-2">{t('Settings')}</Link>
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={amountId}>{t('Total (sats)')}</Label>
            <SatsInput id={amountId} inputMode="numeric" autoComplete="off" value={amount} placeholder="21000"
              maximum={9_999_999_999} onValueChange={setAmount} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={noteId}>{t('For')}</Label>
            <Input id={noteId} value={note} maxLength={140} placeholder={t('Dinner')} onChange={(event) => setNote(event.target.value)} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor={meId} className="font-normal">{t('Include my share')}</Label>
            <Switch id={meId} checked={includeMe} onCheckedChange={setIncludeMe} />
          </div>
          <fieldset className="space-y-1">
            <legend className="mb-1 text-sm font-medium">{t('Who pays')}</legend>
            <ScrollArea asChild>
              <ul className="max-h-56 space-y-1">
                {everyone.map((pubkey) => (
                  <li key={pubkey}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-accent/60">
                      <Checkbox checked={!left.has(pubkey)} onCheckedChange={(on) => toggle(pubkey, on === true)} />
                      <UserAvatar pubkey={pubkey} className="size-8" />
                      <AuthorName pubkey={pubkey} className="min-w-0 flex-1 truncate" />
                    </label>
                  </li>
                ))}
              </ul>
            </ScrollArea>
          </fieldset>
          <p role="status" className="rounded-lg bg-muted p-3 text-center text-sm">
            {share >= 1 ? tf('{n} sats each, from {people} people', { n: share.toLocaleString(), people: members.length }) : t('Enter the total')}
          </p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button disabled={!valid || busy} onClick={() => void submit()}>{t('Send')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
