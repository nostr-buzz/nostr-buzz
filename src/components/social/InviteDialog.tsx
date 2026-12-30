import { useQuery } from '@tanstack/react-query';
import { Copy, RefreshCw, Share2 } from 'lucide-react';
import { useEffect } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import { fetchInvites, inviteLink } from '@/lib/invites';
import { PUSH_SERVER } from '@/lib/push/client';

/** The account's own invite link, as text and QR code, and how close it is to the badge. */
export default function InviteDialog({ pubkey, onOpenChange }: { pubkey: string; onOpenChange: (open: boolean) => void }) {
  const { toast } = useToast();
  const { inviteCode, changeInviteCode } = useDM();
  const link = inviteLink(pubkey, inviteCode);
  useEffect(() => {
    if (!inviteCode) changeInviteCode();
  }, [inviteCode, changeInviteCode]);
  const invites = useQuery({
    queryKey: ['invites', pubkey],
    enabled: !!PUSH_SERVER,
    staleTime: 60_000,
    queryFn: ({ signal }) => fetchInvites(pubkey, signal),
  });
  const number = (value: number) => new Intl.NumberFormat(locale()).format(value);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast({ title: t('Link copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Invite friends')}</DialogTitle>
          <DialogDescription>{t('Friends who join connect with you.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4 text-center">
          <QRCodeCanvas value={link} size={208} className="mx-auto rounded-2xl" />
          <p dir="ltr" className="rounded-xl bg-muted px-3 py-2 text-sm break-all select-all">{link}</p>
          {invites.data && (
            <div>
              <div role="progressbar" aria-label={t('Friends joined')} aria-valuemin={0} aria-valuemax={invites.data.goal} aria-valuenow={Math.min(invites.data.count, invites.data.goal)}
                className="h-2 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (invites.data.count / invites.data.goal) * 100)}%` }} />
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                {invites.data.count >= invites.data.goal ? t('You earned it! See Badges.')
                  : `${tf('Friends joined: {n}', { n: number(invites.data.count) })} · ${tf('Bring {n} friends and get a badge.', { n: number(invites.data.goal) })}`}
              </p>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" className="sm:me-auto" title={t('The old link stops connecting people')}
            onClick={() => { changeInviteCode(); toast({ title: t('New link ready') }); }}><RefreshCw aria-hidden="true" /> {t('New link')}</Button>
          <Button type="button" variant="outline" onClick={() => void copy()}><Copy aria-hidden="true" /> {t('Copy link')}</Button>
          {typeof navigator.share === 'function' && (
            <Button type="button" onClick={() => void navigator.share({ title: 'nostr.buzz', url: link }).catch(() => undefined)}><Share2 aria-hidden="true" /> {t('Share')}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
