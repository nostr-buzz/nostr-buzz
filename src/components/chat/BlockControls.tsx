import { Ban, ShieldCheck } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { TrustBadge } from '@/components/social/TrustBadge';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuthor } from '@/hooks/useAuthor';
import { useBlockActions, useBlockList } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { nowSeconds } from '@/lib/dm/nip17';
import { BLOCK_TERMS, readTempBlocks } from '@/lib/tempBlocks';
import { cn } from '@/lib/utils';
import { displayName } from '@/lib/format';

import { locale, t, tf } from '@/lib/i18n';

const endTime = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });
/** "Block X?" confirmation. */
export function BlockDialog({ pubkey, open, onOpenChange, children }: {
  pubkey: string; open?: boolean; onOpenChange?: (open: boolean) => void; children?: ReactElement;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {children && <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>}
      <AlertDialogContent>
        <BlockConfirmation pubkey={pubkey} />
      </AlertDialogContent>
    </AlertDialog>
  );
}

function BlockConfirmation({ pubkey }: { pubkey: string }) {
  const author = useAuthor(pubkey);
  const { block } = useBlockActions();
  const [term, setTerm] = useState<(typeof BLOCK_TERMS)[number]['id']>('forever');
  const seconds = BLOCK_TERMS.find(item => item.id === term)?.seconds ?? 0;
  return <>
    <AlertDialogHeader>
      <AlertDialogTitle>{t('Block')}{' '}<span dir="auto">{displayName(pubkey, author.data?.metadata)}</span>?</AlertDialogTitle>
    </AlertDialogHeader>
    <AlertDialogBody>
      <AlertDialogDescription>{t('Their posts and notifications will be hidden. You won\'t receive messages, buzzes or calls from them. They won\'t be told.')}</AlertDialogDescription>
      <div role="radiogroup" aria-label={t('How long')} className="mt-4 grid grid-cols-3 gap-2">
        {BLOCK_TERMS.map(item => (
          <button key={item.id} type="button" role="radio" aria-checked={term === item.id} onClick={() => setTerm(item.id)}
            className={cn(
              'min-h-11 rounded-xl border px-2 py-2 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              term === item.id ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-accent',
            )}>
            {t(item.label)}
          </button>
        ))}
      </div>
    </AlertDialogBody>
    <AlertDialogFooter>
      <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
      <AlertDialogAction variant="destructive" onClick={() => block(pubkey, seconds ? nowSeconds() + seconds : undefined)}>{t('Block')}</AlertDialogAction>
    </AlertDialogFooter>
  </>;
}

/** Shown instead of the composer in a chat with someone the user blocked. */
export function BlockedNotice({ pubkey }: { pubkey: string }) {
  const { unblock, pending } = useBlockActions();
  const youBlocked = t('You blocked {name}.').split('{name}');
  return (
    <div className="border-t bg-background/90 px-4 pt-3 pb-[max(0.75rem,var(--safe-bottom))] backdrop-blur-md">
      <div className="mx-auto flex max-w-4xl items-center gap-3">
        <Ban className="size-5 shrink-0 text-destructive" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-sm">
          {youBlocked[0]}<AuthorName pubkey={pubkey} className="font-semibold" />{youBlocked[1]}
        </p>
        <Button variant="outline" className="shrink-0 rounded-full" disabled={pending} onClick={() => unblock(pubkey)}>
          <ShieldCheck /> {t('Unblock')}
        </Button>
      </div>
    </div>
  );
}

/** Everyone the user blocked, with a way to unblock each. */
export function BlockedPeopleDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data } = useBlockList();
  const { unblock } = useBlockActions();
  const me = useCurrentUser().user?.pubkey;
  const pubkeys = data?.pubkeys ?? [];
  // Read as the list opens: when each temporary block ends.
  const ends = open && me ? readTempBlocks(me) : {};

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent flush className="max-h-[85dvh] gap-0 overflow-hidden sm:max-w-md">
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle>{t('Blocked')}</DialogTitle>
          <DialogDescription>{t('Saved in your Nostr mute list, so it works on every device.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="max-h-[60dvh]">
          {data?.unreadable && (
            <p className="mx-6 mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm dark:bg-amber-400/10">
              {t('Some blocks are encrypted and this login can\'t read them.')}
            </p>
          )}
          {pubkeys.length === 0 ? (
            <p className="px-6 py-10 text-center text-muted-foreground">{t('No one is blocked.')}</p>
          ) : (
            <ul className="divide-y">
              {pubkeys.map((pubkey) => (
                <li key={pubkey} className="flex items-center gap-3 px-6 py-3">
                  <UserAvatar pubkey={pubkey} className="size-10" />
                  <span className="min-w-0 flex-1">
                    <AuthorName pubkey={pubkey} className="block truncate font-medium" />
                    {ends[pubkey] !== undefined && (
                      <span className="block truncate text-sm text-muted-foreground">{tf('Until {when}', { when: endTime.format(ends[pubkey] * 1000) })}</span>
                    )}
                  </span>
                  <Button variant="outline" size="sm" className="shrink-0 rounded-full pointer-coarse:h-11" onClick={() => unblock(pubkey)}>
                    {t('Unblock')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

/** Above the composer in a message request: a quick way to block a stranger. */
export function RequestNotice({ pubkey }: { pubkey: string }) {
  const [confirm, setConfirm] = useState(false);
  const notContact = t("{name} isn't in your contacts. Reply to accept.").split('{name}');
  return (
    <div className="border-t bg-amber-50 px-4 py-2.5 dark:bg-amber-400/10">
      <div className="mx-auto flex max-w-4xl items-center gap-3">
        <p className="min-w-0 flex-1 text-sm">
          {notContact[0]}<AuthorName pubkey={pubkey} className="font-semibold" />{notContact[1]}
        </p>
        <TrustBadge pubkey={pubkey} />
        <Button variant="ghost" size="sm" className="shrink-0 rounded-full text-destructive hover:text-destructive pointer-coarse:h-11" onClick={() => setConfirm(true)}>
          <Ban /> {t('Block')}
        </Button>
      </div>
      <BlockDialog pubkey={pubkey} open={confirm} onOpenChange={setConfirm} />
    </div>
  );
}
