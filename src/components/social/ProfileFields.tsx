import { AtSign, CloudSun, Copy, ExternalLink, Mail, Wallet } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';

import { MessageText } from '@/components/chat/MessageText';
import { SiteIcon } from '@/components/media/SiteIcon';
import { TrackPlayer } from '@/components/media/TrackPlayer';
import { StationNow } from '@/components/social/library/WeatherView';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { useCoversMedia } from '@/hooks/useCovers';
import { useToast } from '@/hooks/useToast';
import { prettyLink } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import type { ProfileField } from '@/lib/profileExtras';
import { fieldKind, fieldTitle, readStation, walletName, walletType } from '@/lib/profileFields';
import { useProfilePath } from '@/lib/profilePath';
import { sanitizeUrl } from '@/lib/sanitize';
import { addressRoute } from '@/lib/social/library';
import { paymentTarget } from '@/lib/social/profileLinks';
import { WEATHER_STATION } from '@/lib/social/weather';

const press = 'min-w-0 flex-1 rounded-sm text-left rtl:text-right hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** One detail of a profile: an icon, what it is, and the thing itself. */
export function DetailRow({ icon, label, href, to, onOpen, children, after }: { icon: ReactNode; label: string; href?: string; to?: string; onOpen?: () => void; children: ReactNode; after?: ReactNode }) {
  const text = <>
    <span className="block truncate text-xs text-muted-foreground" dir="auto">{label}</span>
    <bdi className="block truncate text-sm font-medium">{children}</bdi>
  </>;
  return (
    <li className="flex min-h-11 items-center gap-3">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4">{icon}</span>
      {href
        ? <a href={href} target={href.startsWith('https:') ? '_blank' : undefined} rel="noopener noreferrer nofollow" className={press}>{text}</a>
        : to ? <Link to={to} className={press}>{text}</Link>
          : onOpen ? <button type="button" aria-haspopup="dialog" className={press} onClick={onOpen}>{text}</button>
            : <span className="min-w-0 flex-1 text-left rtl:text-right">{text}</span>}
      {after}
    </li>
  );
}

export function CopyButton({ name, value }: { name: string; value: string }) {
  const { toast } = useToast();
  const label = tf('Copy {name}', { name });
  return (
    <button type="button" aria-label={label} title={label}
      onClick={() => void navigator.clipboard.writeText(value).then(() => toast({ title: t('Copied') }), () => toast({ title: t('Could not copy'), variant: 'destructive' }))}
      className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-11">
      <Copy aria-hidden="true" className="size-3.5" />
    </button>
  );
}

/** An address to pay to. Opens its QR code, to scan with a wallet on another device. */
export function PaymentRow({ name, address, href }: { name: string; address: string; href?: string }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const copy = () => void navigator.clipboard.writeText(address).then(() => toast({ title: t('Copied') }), () => toast({ title: t('Could not copy'), variant: 'destructive' }));
  return (
    <>
      <DetailRow icon={<Wallet />} label={name} onOpen={() => setOpen(true)} after={<CopyButton name={name} value={address} />}>{address}</DetailRow>
      {open && (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader><DialogTitle>{name}</DialogTitle><DialogDescription>{t('Scan it with your wallet, or copy the address.')}</DialogDescription></DialogHeader>
            <DialogBody className="space-y-4">
              <div className="mx-auto w-fit rounded-2xl border bg-white p-3"><QRCodeCanvas value={href ?? address} size={224} /></div>
              <p dir="ltr" className="rounded-xl bg-muted px-3 py-2.5 text-center font-mono text-sm wrap-anywhere select-all">{address}</p>
            </DialogBody>
            <DialogFooter>
              {href && <Button asChild variant="outline"><a href={href} target={href.startsWith('https:') ? '_blank' : undefined} rel="noopener noreferrer nofollow"><ExternalLink /> {t('Open')}</a></Button>}
              <Button type="button" onClick={copy}><Copy /> {t('Copy address')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function Block({ title, children }: { title?: string; children: ReactNode }) {
  return <li className="py-1.5">{title && <p dir="auto" className="mb-1.5 truncate text-sm font-medium">{title}</p>}{children}</li>;
}

function MediaField({ pubkey, url, video, title }: { pubkey: string; url: string; video: boolean; title: string }) {
  const covers = useCoversMedia();
  const [shown, setShown] = useState(false);
  const one = new Set([url]);
  return (
    <Block title={title}>
      <MessageText content={url} imageUrls={video ? undefined : one} videoUrls={video ? one : undefined} mediaAlts={title ? new Map([[url, title]]) : undefined}
        cover={covers(pubkey) && !shown ? { label: t("From someone you don't follow"), onShow: () => setShown(true) } : undefined} />
    </Block>
  );
}

/** A line someone added to their profile, as what it is: a song plays, a wallet has its code, a station tells the weather. */
export function ProfileFieldRow({ pubkey, field }: { pubkey: string; field: ProfileField }) {
  const profile = useProfilePath(pubkey);
  const { label, value } = field;
  const kind = fieldKind(field);
  const url = sanitizeUrl(value);
  switch (kind) {
    case 'music': {
      if (!url) return null;
      const title = fieldTitle(label);
      return <Block title={title || t('Song')}><TrackPlayer track={{ key: `profile:${pubkey}:${url}`, src: url, title: title || t('Song'), pubkey, to: profile }} /></Block>;
    }
    case 'photo': case 'video': return url ? <MediaField pubkey={pubkey} url={url} video={kind === 'video'} title={fieldTitle(label)} /> : null;
    case 'email': return <DetailRow icon={<Mail />} label={t('Email')} href={`mailto:${value}`} after={<CopyButton name={t('Email')} value={value} />}>{value}</DetailRow>;
    case 'wallet': {
      const target = paymentTarget(walletType(label, value), value);
      return <PaymentRow name={walletName(label)} address={value} href={target?.href.startsWith('payto:') ? undefined : target?.href} />;
    }
    case 'weather': {
      const station = readStation(value);
      return station ? (
        <Block title={t('Weather')}>
          <Link to={addressRoute({ kind: WEATHER_STATION, pubkey: station, identifier: '' })} className="flex items-start gap-3 rounded-2xl border bg-muted/40 p-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <CloudSun aria-hidden="true" className="size-6 shrink-0 text-amber-600 dark:text-amber-400" /><div className="min-w-0 flex-1"><StationNow pubkey={station} /></div>
          </Link>
        </Block>
      ) : null;
    }
    case 'link': return <DetailRow icon={url ? <SiteIcon url={url} /> : <AtSign />} label={label} href={url}>{prettyLink(value)}</DetailRow>;
    default: return <DetailRow icon={<AtSign />} label={label}>{value}</DetailRow>;
  }
}
