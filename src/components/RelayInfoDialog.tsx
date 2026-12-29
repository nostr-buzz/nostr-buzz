import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Newspaper, Server, SlidersHorizontal } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';

import { ProfileLink } from '@/components/ProfileLink';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { RelayManageDialog, RelayMembership } from '@/components/social/RelayManageDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { t } from '@/lib/i18n';
import { sourceRoute } from '@/lib/social/sources';
import { relayInfoQuery } from '@/lib/relayInfo';

const linkClass = 'inline-flex min-w-0 items-center gap-1 text-amber-700 hover:underline dark:text-amber-400';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-end break-words">{children}</dd>
    </div>
  );
}

function Outside({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={linkClass}>{children}<ExternalLink aria-hidden="true" className="size-3.5 shrink-0" /></a>;
}

/** What a relay says about itself: who runs it, what it asks for and what it supports (NIP-11). */
export function RelayInfoDialog({ relay, onClose }: { relay: string; onClose: () => void }) {
  const query = useQuery(relayInfoQuery(relay));
  const { user } = useCurrentUser();
  const [managing, setManaging] = useState(false);
  const info = query.data;
  const host = relay.replace(/^wss?:\/\//, '').replace(/\/$/, '');
  const rules = info ? [
    info.authRequired && t('Login needed'),
    info.paymentRequired && t('Paid'),
    info.restrictedWrites && t('Limited posting'),
  ].filter((rule): rule is string => !!rule) : [];
  const pages = info ? [
    [info.policyUrl, t('Posting rules')], [info.termsUrl, t('Terms')], [info.privacyUrl, t('Privacy')], [info.paymentsUrl, t('Payment page')],
  ].filter((page): page is [string, string] => !!page[0]) : [];
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3 text-start">
            <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-muted text-muted-foreground">
              {info?.icon
                ? <BlobImage src={info.icon} variant="avatar" className="size-full" imgClassName="size-full object-cover" fallback={<Server aria-hidden="true" className="size-6" />} />
                : <Server aria-hidden="true" className="size-6" />}
            </span>
            <div className="min-w-0">
              <DialogTitle className="truncate" dir="auto">{info?.name ?? host}</DialogTitle>
              <DialogDescription className="truncate" dir="ltr">{host}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <DialogBody>
          {query.isPending ? (
            <div aria-busy="true" className="space-y-3"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-4/5" /><Skeleton className="h-24 w-full rounded-xl" /></div>
          ) : !info ? (
            <div className="rounded-2xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
              <p>{t('This relay shares no details.')}</p>
              <Button type="button" variant="outline" className="mt-4 rounded-full" disabled={query.isFetching} onClick={() => void query.refetch()}>{t('Try again')}</Button>
            </div>
          ) : (
            <>
              {info.description && <p dir="auto" className="pb-2 text-[15px] break-words whitespace-pre-wrap">{info.description}</p>}
              <dl className="divide-y">
                {rules.length > 0 && <Row label={t('Rules')}>{rules.join(' · ')}</Row>}
                {info.admission && <Row label={t('Joining fee')}><span dir="ltr">{info.admission}</span></Row>}
                {info.pubkey && (
                  <Row label={t('Run by')}>
                    <ProfileLink pubkey={info.pubkey} onClick={onClose} className={linkClass}>
                      <UserAvatar pubkey={info.pubkey} className="size-5" /><AuthorName pubkey={info.pubkey} className="truncate" />
                    </ProfileLink>
                  </Row>
                )}
                {info.contact && <Row label={t('Contact')}><span dir="ltr">{info.contact.replace(/^mailto:/i, '')}</span></Row>}
                {info.software && (
                  <Row label={t('Software')}>
                    <span dir="ltr">{info.softwareUrl ? <Outside href={info.softwareUrl}>{info.software}</Outside> : info.software}{info.version && ` ${info.version}`}</span>
                  </Row>
                )}
                {pages.length > 0 && <Row label={t('Pages')}><span className="flex flex-wrap justify-end gap-x-3 gap-y-1">{pages.map(([href, name]) => <Outside key={name} href={href}>{name}</Outside>)}</span></Row>}
              </dl>
              <div className="border-t py-3">
                <Button asChild variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11"><Link to={sourceRoute({ type: 'relay', value: relay })} onClick={onClose}><Newspaper /> {t('See its posts')}</Link></Button>
              </div>
              {info.nips.includes(43) && <RelayMembership relay={relay} info={info} />}
              {user && info.nips.includes(86) && (
                <div className="flex items-center justify-between gap-3 border-t py-3">
                  <span className="text-sm text-muted-foreground">{t('Is this relay yours?')}</span>
                  <Button variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => setManaging(true)}><SlidersHorizontal /> {t('Manage')}</Button>
                </div>
              )}
              {managing && <RelayManageDialog relay={relay} info={info} onClose={() => setManaging(false)} />}
              {info.nips.length > 0 && (
                <section className="border-t pt-3">
                  <h3 className="text-sm text-muted-foreground">{t('Supported NIPs')}</h3>
                  <ul className="mt-2 flex flex-wrap gap-1.5" dir="ltr">
                    {info.nips.map(nip => <li key={nip} className="min-w-8 rounded-md bg-muted px-1.5 py-0.5 text-center text-xs font-medium tabular-nums">{String(nip).padStart(2, '0')}</li>)}
                  </ul>
                </section>
              )}
            </>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
