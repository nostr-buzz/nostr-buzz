import { AtSign, BadgeCheck, Cake, ChevronRight, Pencil, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { SiteIcon } from '@/components/media/SiteIcon';
import { MediaTiles, MediaTilesSkeleton } from '@/components/social/MediaTiles';
import { ClosePeopleSection } from '@/components/social/ClosePeople';
import { CopyButton, DetailRow, PaymentRow, ProfileFieldRow } from '@/components/social/ProfileFields';
import { LinksDialog } from '@/components/social/ProfileLinks';
import { SideColumn } from '@/components/social/SocialSidebar';
import { TrendingNow, WhoToFollow } from '@/components/social/WhoToFollow';
import { useAuthor } from '@/hooks/useAuthor';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNip05Verified } from '@/hooks/useNip05';
import { useProfileLinks } from '@/hooks/useProfileLinks';
import { useProfileMedia } from '@/hooks/useProfileMedia';
import { prettyLink, prettyNip05 } from '@/lib/format';
import { t } from '@/lib/i18n';
import { formatBirthday, profileExtras } from '@/lib/profileExtras';
import { useProfilePath } from '@/lib/profilePath';
import { sanitizeUrl } from '@/lib/sanitize';
import { LOVE_LIST, TOP_PEOPLE } from '@/lib/social/closePeople';
import { readSource, sourceRoute } from '@/lib/social/sources';
import { contentWarning } from '@/lib/social/notes';

const TILES = 9;

const CARD = 'rounded-2xl border bg-card p-4 text-card-foreground shadow-sm';

/** Their newest photos and videos, square, three in a row. */
function MediaCollage({ pubkey }: { pubkey: string }) {
  const media = useProfileMedia(pubkey);
  const home = useProfilePath(pubkey);
  const tiles = useMemo(() => media.tiles.filter((tile) => (!tile.video || tile.poster) && contentWarning(tile.event) === undefined).slice(0, TILES), [media.tiles]);
  if (!tiles.length && !media.isLoading) return null;
  return (
    <section aria-label={t('Media')} className={CARD}>
      <h2 className="mb-3 font-display text-base font-bold">
        <Link to={`${home}?tab=media`} replace preventScrollReset className="group flex items-center justify-between rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          {t('Media')}<ChevronRight aria-hidden="true" className="size-4 text-muted-foreground group-hover:text-foreground rtl:rotate-180" />
        </Link>
      </h2>
      {tiles.length ? <MediaTiles tiles={tiles} square /> : <MediaTilesSkeleton square />}
    </section>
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
  // Everyone else the same site gives an address to.
  const site = readSource('site', metadata?.nip05?.split('@').at(-1));
  const empty = !website && !metadata?.nip05 && !metadata?.lud16 && !birthday && !links.accounts.length && !links.payments.length && !fields.length;
  if (empty && !mine) return null;
  return (
    <section aria-label={t('Details')} className={CARD}>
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
        {website && <DetailRow icon={<SiteIcon url={website} />} label={t('Website')} href={website}>{prettyLink(website)}</DetailRow>}
        {metadata?.nip05 && (
          <DetailRow icon={verified ? <BadgeCheck className="text-amber-700 dark:text-amber-400" /> : <AtSign />} label={verified ? t('Verified address') : t('Nostr address')} to={site && sourceRoute(site)}>{prettyNip05(metadata.nip05)}</DetailRow>
        )}
        {metadata?.lud16 && <DetailRow icon={<Zap />} label={t('Lightning address')} after={<CopyButton name={t('Lightning address')} value={metadata.lud16} />}>{metadata.lud16}</DetailRow>}
        {birthday && <DetailRow icon={<Cake />} label={t('Birthday')}>{formatBirthday(birthday)}</DetailRow>}
        {links.accounts.map((account) => (
          <DetailRow key={account.network + account.identity} icon={account.href ? <SiteIcon url={account.href} /> : <AtSign />} label={account.name} href={account.href}>{account.label}</DetailRow>
        ))}
        {links.payments.map((target) => <PaymentRow key={target.type} {...target} />)}
        {fields.map((field, index) => <ProfileFieldRow key={index} pubkey={pubkey} field={field} />)}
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
      {!blocked && <ClosePeopleSection key={`top-${pubkey}`} kind={TOP_PEOPLE} pubkey={pubkey} mine={mine} className={CARD} />}
      {!blocked && <ClosePeopleSection key={`loved-${pubkey}`} kind={LOVE_LIST} pubkey={pubkey} mine={mine} className={CARD} />}
      {!blocked && <Details key={pubkey} pubkey={pubkey} mine={mine} />}
      <WhoToFollow />
      <TrendingNow />
    </SideColumn>
  );
}
