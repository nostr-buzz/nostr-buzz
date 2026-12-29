import { AtSign, Copy, Loader2, Music, Pencil, Plus, SmilePlus, Trash2, Wallet } from 'lucide-react';
import { type FormEvent, type ReactNode, useId, useState } from 'react';

import { CustomEmojiText } from '@/components/CustomEmoji';
import { SiteIcon } from '@/components/media/SiteIcon';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuthor } from '@/hooks/useAuthor';
import { useProfileLinks, usePublishProfileLink } from '@/hooks/useProfileLinks';
import { useToast } from '@/hooks/useToast';
import { nowSeconds } from '@/lib/dm/nip17';
import { prettyLink } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { profileExtras } from '@/lib/profileExtras';
import { sanitizeUrl } from '@/lib/sanitize';
import {
  type LinkedAccount, LINKED_ACCOUNTS, parseProof, PAYMENT_OPTIONS, PAYMENT_TARGETS, type PaymentTarget, proofText, readAccounts, readPayments, USER_STATUS, type UserStatus,
} from '@/lib/social/profileLinks';
import { cn } from '@/lib/utils';

type Links = ReturnType<typeof useProfileLinks>;
const row = 'flex min-h-8 w-fit max-w-full min-w-0 items-center gap-2 rounded text-[15px] focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-10 [a&]:hover:underline';
const value = 'min-w-0 truncate font-medium text-amber-700 dark:text-amber-400';
const accountTag = (item: LinkedAccount) => ['i', `${item.network}:${item.identity}`, item.proof];
const paymentTag = (item: PaymentTarget) => ['payto', item.type, item.address];

function useCopy() {
  const { toast } = useToast();
  return (value: string) => void navigator.clipboard.writeText(value).then(
    () => toast({ title: t('Copied') }), () => toast({ title: t('Could not copy'), variant: 'destructive' }));
}

function StatusText({ status }: { status: UserStatus }) {
  const text = <bdi className="line-clamp-2 min-w-0 wrap-anywhere"><CustomEmojiText text={status.text} tags={status.emojiTags} /></bdi>;
  return status.href ? <a href={status.href} target="_blank" rel="noopener noreferrer nofollow" className="min-w-0 hover:underline">{text}</a> : text;
}

/** What someone is doing now, as a speech bubble from their photo. On one's own page it is also where to change it. */
export function ProfileStatus({ pubkey, mine, className }: { pubkey: string; mine: boolean; className?: string }) {
  const links = useProfileLinks(pubkey);
  const [editing, setEditing] = useState(false);
  const { status, music } = links;
  const editable = mine && links.ready;
  if (!status && !music && !editable) return null;
  return (
    <div className={cn('flex', className)}>
      <div className="relative max-w-full min-w-0 rounded-[1.25rem] bg-popover px-3.5 py-1.5 text-[15px] font-medium text-popover-foreground shadow-md shadow-black/15 motion-safe:animate-in motion-safe:zoom-in-90 motion-safe:fade-in-0 motion-safe:origin-bottom-left rtl:motion-safe:origin-bottom-right">
        {/* The tail, toward the photo. */}
        <svg aria-hidden="true" viewBox="0 0 16 14" className="absolute start-1 -bottom-2 h-3.5 w-4 fill-popover rtl:-scale-x-100"><path d="M4 0C5 6 4 10 0 13.5 7 13 12 9 14 2Z" /></svg>
        {status && (
          <p className="flex min-w-0 items-center gap-1.5">
            <span className="sr-only">{t('Status')}: </span><StatusText status={status} />
            {editable && (
              <button type="button" aria-label={t('Edit status')} title={t('Edit status')} onClick={() => setEditing(true)}
                className="-my-1 -me-1.5 grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:size-11"><Pencil aria-hidden="true" className="size-3.5" /></button>
            )}
          </p>
        )}
        {!status && editable && (
          <button type="button" onClick={() => setEditing(true)} className="inline-flex min-h-7 items-center gap-1.5 rounded text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-9">
            <SmilePlus aria-hidden="true" className="size-4" />{t('Set status')}
          </button>
        )}
        {music && <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground"><Music role="img" aria-label={t('Listening to')} className="size-4 shrink-0" /><StatusText status={music} /></p>}
      </div>
      {editing && <StatusDialog links={links} onClose={() => setEditing(false)} />}
    </div>
  );
}

/** Under someone's bio: their accounts elsewhere, where to pay them and the lines they added. */
export function ProfileLinks({ pubkey, mine, className }: { pubkey: string; mine: boolean; className?: string }) {
  const links = useProfileLinks(pubkey);
  const copy = useCopy();
  const { fields } = profileExtras(useAuthor(pubkey).data?.event);
  const [editing, setEditing] = useState(false);
  const { accounts, payments } = links;
  return (
    <>
      {(accounts.length > 0 || payments.length > 0 || fields.length > 0 || (mine && links.ready)) && (
        <ul className={cn('mt-2.5', className)} aria-label={t('Links')}>
          {accounts.map((account) => {
            const content = <>{account.href ? <SiteIcon url={account.href} /> : <AtSign aria-hidden="true" className="size-4 text-muted-foreground" />}<span className="shrink-0 text-muted-foreground">{account.name}</span><bdi className={value}>{account.label}</bdi></>;
            return (
              <li key={account.network + account.identity} className="max-w-full min-w-0">
                {account.href
                  ? <a href={account.href} target="_blank" rel="noopener noreferrer nofollow" className={row} title={account.proven ? t('Open proof') : undefined}>{content}</a>
                  : <span className={row}>{content}</span>}
              </li>
            );
          })}
          {payments.map((target) => (
            <li key={target.type + target.address} className="flex max-w-full min-w-0 items-center">
              <a href={target.href} rel="noopener noreferrer nofollow" target={target.href.startsWith('https:') ? '_blank' : undefined} className={row}>
                <Wallet aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /><bdi className={value}>{target.name}</bdi>
              </a>
              <button type="button" aria-label={tf('Copy {name}', { name: target.name })} onClick={() => copy(target.address)}
                className="grid size-8 shrink-0 place-items-center rounded-full hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:size-11"><Copy className="size-3.5" /></button>
            </li>
          ))}
          {fields.map(({ label, value: text }, index) => {
            const href = sanitizeUrl(text);
            const content = <>{href && <SiteIcon url={href} />}<span className="shrink-0 text-muted-foreground">{label}</span><bdi className={value}>{href ? prettyLink(text) : text}</bdi></>;
            return (
              <li key={index} className="max-w-full min-w-0">
                {href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={row}>{content}</a> : <span className={row}>{content}</span>}
              </li>
            );
          })}
          {mine && links.ready && <li><button type="button" className={row} onClick={() => setEditing(true)}><AtSign aria-hidden="true" className="size-4" />{t('Accounts and payments')}</button></li>}
        </ul>
      )}
      {editing && <LinksDialog pubkey={pubkey} links={links} onClose={() => setEditing(false)} />}
    </>
  );
}

const DURATIONS = [
  { value: '0', label: t("Don't clear") }, { value: '3600', label: t('1 hour') }, { value: '14400', label: t('4 hours') },
  { value: '86400', label: t('1 day') }, { value: '604800', label: t('1 week') },
];

function StatusDialog({ links, onClose }: { links: Links; onClose: () => void }) {
  const { status } = links;
  const [text, setText] = useState(status?.text ?? '');
  const [link, setLink] = useState(status?.href ?? '');
  const [lasts, setLasts] = useState('0');
  const publish = usePublishProfileLink();
  const { toast } = useToast();
  const id = useId();
  const href = sanitizeUrl(link);
  const badLink = !!link.trim() && !href;
  const save = (content: string) => publish.mutate({
    kind: USER_STATUS, content, base: links.statusEvent,
    tags: [['d', 'general'], ...(content && href ? [['r', href]] : []), ...(content && lasts !== '0' ? [['expiration', String(nowSeconds() + Number(lasts))]] : []), ['alt', 'User status']],
  }, { onSuccess: onClose, onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }) });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() && !badLink) save(text.trim());
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader><DialogTitle>{t('Status')}</DialogTitle><DialogDescription>{t('Anyone on Nostr can see it.')}</DialogDescription></DialogHeader>
          <DialogBody className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={`${id}t`}>{t('What are you doing?')}</Label>
              <Input id={`${id}t`} value={text} maxLength={100} dir="auto" autoFocus onChange={(event) => setText(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}l`}>{t('Link')} <span className="font-normal text-muted-foreground">{t('(optional)')}</span></Label>
              <Input id={`${id}l`} value={link} dir="ltr" placeholder="https://" aria-invalid={badLink} onChange={(event) => setLink(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}d`}>{t('Clear after')}</Label>
              <Combobox id={`${id}d`} value={lasts} options={DURATIONS} onValueChange={setLasts} />
            </div>
          </DialogBody>
          <DialogFooter>
            {status && <Button type="button" variant="outline" disabled={publish.isPending} onClick={() => save('')}>{t('Clear status')}</Button>}
            <Button type="submit" disabled={!text.trim() || badLink || publish.isPending}>{publish.isPending && <Loader2 className="motion-safe:animate-spin" />}{t('Save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Rows({ children }: { children: ReactNode[] }) {
  return children.length ? <ul className="divide-y rounded-xl border">{children}</ul> : null;
}

function Row({ name, value, onRemove }: { name: string; value: string; onRemove: () => void }) {
  return (
    <li className="flex min-w-0 items-center gap-2 py-1 ps-3 pe-1 text-sm">
      <span className="shrink-0 text-muted-foreground">{name}</span><bdi className="min-w-0 flex-1 truncate font-medium">{value}</bdi>
      <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={tf('Remove {name}', { name: value })} onClick={onRemove}><Trash2 /></Button>
    </li>
  );
}

export function LinksDialog({ pubkey, links, onClose }: { pubkey: string; links: Links; onClose: () => void }) {
  // As they were when the window opened, so a refresh behind it changes nothing here.
  const [start] = useState(links);
  const [accounts, setAccounts] = useState(start.accounts);
  const [payments, setPayments] = useState(start.payments);
  const [proof, setProof] = useState('');
  const [type, setType] = useState('bitcoin');
  const [address, setAddress] = useState('');
  const publish = usePublishProfileLink();
  const { toast } = useToast();
  const copy = useCopy();

  const addAccount = () => {
    const tag = parseProof(proof);
    const added = tag && readAccounts([tag])[0];
    if (!added) return toast({ title: t('That link is not a proof'), description: t('Use a post on X, Bluesky or Mastodon, or a GitHub gist.'), variant: 'destructive' });
    setAccounts([...accounts.filter((item) => item.network !== added.network || item.identity !== added.identity), added]);
    setProof('');
  };
  const addPayment = () => {
    const added = readPayments([['payto', type, address.trim()]])[0];
    if (!added) return toast({ title: t('That address is not valid'), variant: 'destructive' });
    setPayments([...payments.filter((item) => item.type !== added.type || item.address !== added.address), added]);
    setAddress('');
  };

  /** The list as edited. Tags this app does not know stay as they are. */
  const publishList = async (kind: number, base: Links['linkedEvent'], before: string[][], after: string[][]) => {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const known = new Set(before.map((tag) => JSON.stringify(tag.slice(0, kind === LINKED_ACCOUNTS ? 2 : 3))));
    const others = (base?.tags ?? []).filter((tag) => tag[0] !== 'client' && !known.has(JSON.stringify(tag.slice(0, kind === LINKED_ACCOUNTS ? 2 : 3))));
    await publish.mutateAsync({ kind, content: base?.content, base, tags: [...others, ...after] });
  };
  const save = async () => {
    try {
      await publishList(LINKED_ACCOUNTS, start.linkedEvent, start.accounts.map(accountTag), accounts.map(accountTag));
      await publishList(PAYMENT_TARGETS, start.paymentsEvent, start.payments.map(paymentTag), payments.map(paymentTag));
      onClose();
    } catch (error) {
      toast({ title: t('Could not save'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !publish.isPending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{t('Accounts and payments')}</DialogTitle><DialogDescription>{t('Anyone on Nostr can see it.')}</DialogDescription></DialogHeader>
        <DialogBody className="space-y-8">
          <section className="space-y-3">
            <h3 className="font-semibold">{t('Accounts')}</h3>
            <Rows>{accounts.map((item) => <Row key={item.network + item.identity} name={item.name} value={item.label} onRemove={() => setAccounts(accounts.filter((other) => other !== item))} />)}</Rows>
            <p className="text-sm text-muted-foreground">{t('Post this text from the other account, then paste the link of that post.')}</p>
            <div className="flex items-center gap-2 rounded-xl border py-1 ps-3 pe-1 text-sm">
              <span dir="ltr" className="min-w-0 flex-1 truncate">{proofText(pubkey)}</span>
              <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label={t('Copy text')} onClick={() => copy(proofText(pubkey))}><Copy /></Button>
            </div>
            <div className="flex gap-2">
              <Input value={proof} dir="ltr" placeholder="https://" aria-label={t('Link of the post')} onChange={(change) => setProof(change.target.value)} />
              <Button type="button" variant="outline" size="icon" className="shrink-0" aria-label={t('Add account')} disabled={!proof.trim()} onClick={addAccount}><Plus /></Button>
            </div>
          </section>
          <section className="space-y-3">
            <h3 className="font-semibold">{t('Payment addresses')}</h3>
            <Rows>{payments.map((item) => <Row key={item.type + item.address} name={item.name} value={item.address} onRemove={() => setPayments(payments.filter((other) => other !== item))} />)}</Rows>
            <Combobox value={type} options={PAYMENT_OPTIONS} onValueChange={setType} aria-label={t('Type')} />
            <div className="flex gap-2">
              <Input value={address} dir="ltr" placeholder={t('Address')} aria-label={t('Address')} onChange={(change) => setAddress(change.target.value)} />
              <Button type="button" variant="outline" size="icon" className="shrink-0" aria-label={t('Add address')} disabled={!address.trim()} onClick={addPayment}><Plus /></Button>
            </div>
          </section>
        </DialogBody>
        <DialogFooter>
          <Button type="button" disabled={publish.isPending || !!proof.trim() || !!address.trim()} onClick={() => void save()}>{publish.isPending && <Loader2 className="motion-safe:animate-spin" />}{t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
