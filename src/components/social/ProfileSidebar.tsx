import { AtSign, BadgeCheck, Cake, Copy, Pencil, Wallet, Zap } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ReactNode, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { SiteIcon } from '@/components/media/SiteIcon';
import { MediaTiles, MediaTilesSkeleton } from '@/components/social/MediaTiles';
import { LinksDialog } from '@/components/social/ProfileLinks';
import { SideColumn } from '@/components/social/SocialSidebar';
import { TrendingNow, WhoToFollow } from '@/components/social/WhoToFollow';
import { useAuthor } from '@/hooks/useAuthor';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNip05Verified } from '@/hooks/useNip05';
import { useProfileLinks } from '@/hooks/useProfileLinks';
import { useProfileFeed } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { prettyLink, prettyNip05 } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { formatBirthday, profileExtras } from '@/lib/profileExtras';
import { sanitizeUrl } from '@/lib/sanitize';
import { mediaTiles } from '@/lib/social/mediaTiles';
import { contentWarning } from '@/lib/social/notes';

const TILES = 9;

function MediaCollage({ pubkey }: { pubkey: string }) {
  // The page's own feed: nothing more is asked of the relays.
  const feed = useProfileFeed(pubkey);
  const tiles = useMemo(() => mediaTiles(feed.events)
    .filter((tile) => (!tile.video || tile.poster) && contentWarning(tile.event) === undefined).slice(0, TILES), [feed.events]);
  if (!tiles.length && !feed.isLoading) return null;
  return (
    <section aria-label={t('Media')}>
      {tiles.length ? <MediaTiles tiles={tiles} row={5} /> : <MediaTilesSkeleton row={5} />}
      {tiles.length === TILES && (
        <Link to={`/${nip19.npubEncode(pubkey)}?tab=media`} replace preventScrollReset
          className="mt-2 flex min-h-9 items-center justify-center rounded-full text-sm font-medium text-muted-foreground hover:bg-accent/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-safe:transition-colors pointer-coarse:min-h-11">
          {t('Show more')}
        </Link>
      )}
    </section>
  );
}

function Row({ icon, label, href, children, after }: { icon: ReactNode; label: string; href?: string; children: ReactNode; after?: ReactNode }) {
  const text = <>
    <span className="block truncate text-xs text-muted-foreground" dir="auto">{label}</span>
    <bdi className="block truncate text-sm font-medium">{children}</bdi>
  </>;
  return (
    <li className="flex min-h-11 items-center gap-3">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4">{icon}</span>
      {href
        ? <a href={href} target={href.startsWith('https:') ? '_blank' : undefined} rel="noopener noreferrer nofollow" className="min-w-0 flex-1 rounded-sm text-left rtl:text-right hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{text}</a>
        : <span className="min-w-0 flex-1 text-left rtl:text-right">{text}</span>}
      {after}
    </li>
  );
}

function CopyButton({ name, value }: { name: string; value: string }) {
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

/** Everything a profile says about someone besides the bio: addresses, accounts, lines of their own. */
function Details({ pubkey, mine }: { pubkey: string; mine: boolean }) {
  const author = useAuthor(pubkey);
  const metadata = author.data?.metadata;
  const { birthday, fields } = profileExtras(author.data?.event);
  const links = useProfileLinks(pubkey);
  const verified = useNip05Verified(metadata?.nip05, pubkey);
  const [editing, setEditing] = useState(false);
  const website = sanitizeUrl(metadata?.website);
  const empty = !website && !metadata?.nip05 && !metadata?.lud16 && !birthday && !links.accounts.length && !links.payments.length && !fields.length;
  if (empty && !mine) return null;
  return (
    <section aria-label={t('Details')} className="rounded-2xl border bg-card p-4 text-card-foreground shadow-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-display text-base font-bold">{t('Details')}</h2>
        {mine && links.ready && (
          <button type="button" aria-label={t('Accounts and payments')} title={t('Accounts and payments')} onClick={() => setEditing(true)}
            className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-11">
            <Pencil aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
      {empty && <p className="text-sm text-muted-foreground">{t('Nothing here yet.')}</p>}
      <ul className="space-y-1">
        {website && <Row icon={<SiteIcon url={website} />} label={t('Website')} href={website}>{prettyLink(website)}</Row>}
        {metadata?.nip05 && (
          <Row icon={verified ? <BadgeCheck className="text-amber-700 dark:text-amber-400" /> : <AtSign />} label={verified ? t('Verified address') : t('Nostr address')}>{prettyNip05(metadata.nip05)}</Row>
        )}
        {metadata?.lud16 && <Row icon={<Zap />} label={t('Lightning address')} after={<CopyButton name={t('Lightning address')} value={metadata.lud16} />}>{metadata.lud16}</Row>}
        {birthday && <Row icon={<Cake />} label={t('Birthday')}>{formatBirthday(birthday)}</Row>}
        {links.accounts.map((account) => (
          <Row key={account.network + account.identity} icon={account.href ? <SiteIcon url={account.href} /> : <AtSign />} label={account.name} href={account.href}>{account.label}</Row>
        ))}
        {links.payments.map((target) => (
          <Row key={target.type + target.address} icon={<Wallet />} label={target.name} href={target.href} after={<CopyButton name={target.name} value={target.address} />}>{target.address}</Row>
        ))}
        {fields.map(({ label, value }, index) => {
          const href = sanitizeUrl(value);
          return <Row key={index} icon={href ? <SiteIcon url={href} /> : <AtSign />} label={label} href={href}>{href ? prettyLink(value) : value}</Row>;
        })}
      </ul>
      {editing && <LinksDialog pubkey={pubkey} links={links} onClose={() => setEditing(false)} />}
    </section>
  );
}

/** The side column of a profile: their photos and videos, their details, then who and what else to see. */
export function ProfileSidebar({ pubkey }: { pubkey: string }) {
  const { user } = useCurrentUser();
  const mine = user?.pubkey === pubkey;
  const blocked = useIsBlocked(mine ? undefined : pubkey);
  return (
    <SideColumn label={t('Profile')}>
      {!blocked && <MediaCollage key={`media-${pubkey}`} pubkey={pubkey} />}
      {!blocked && <Details key={pubkey} pubkey={pubkey} mine={mine} />}
      <WhoToFollow />
      <TrendingNow />
    </SideColumn>
  );
}
