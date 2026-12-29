import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { MessageText } from '@/components/chat/MessageText';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { FollowButton } from '@/components/social/FollowButton';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { useAuthor } from '@/hooks/useAuthor';
import { useFollowerCount } from '@/hooks/useFollowerCount';
import { useFollows } from '@/hooks/useFollows';
import { prettyNip05, shortNpub } from '@/lib/format';
import { t } from '@/lib/i18n';
import { useProfilePath } from '@/lib/profilePath';
import { compactCount } from '@/lib/social/notes';

/**
 * Resting the mouse on someone's name shows who they are and a Follow button, as on X.
 * Touch screens have no hover, so there a tap on the name still opens the profile.
 */
export function ProfileHoverCard({ pubkey, children }: { pubkey: string; children: ReactNode }) {
  return (
    <HoverCard openDelay={500} closeDelay={150}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent align="start" className="w-72 rounded-2xl p-4">
        <Summary pubkey={pubkey} />
      </HoverCardContent>
    </HoverCard>
  );
}

/** Mounted only while the card is open, so a feed of names asks relays for nothing. */
function Summary({ pubkey }: { pubkey: string }) {
  const metadata = useAuthor(pubkey).data?.metadata;
  const following = useFollows(pubkey).data?.length;
  const followers = useFollowerCount(pubkey);
  const profile = useProfilePath(pubkey);
  const count = (value: number | undefined, label: string) => value !== undefined && (
    <span><b className="font-bold text-foreground tabular-nums">{compactCount(value)}</b> {label}</span>
  );
  return (
    <div className="flex flex-col gap-2 text-[15px]">
      <div className="flex items-start justify-between gap-3">
        <Link to={profile} className="rounded-full"><UserAvatar pubkey={pubkey} className="size-14" /></Link>
        <FollowButton pubkey={pubkey} icon={false} />
      </div>
      <div className="min-w-0">
        <Link to={profile} className="block truncate font-bold hover:underline"><AuthorName pubkey={pubkey} /></Link>
        <p className="truncate text-sm text-muted-foreground" dir="ltr">{metadata?.nip05 ? prettyNip05(metadata.nip05) : shortNpub(pubkey)}</p>
      </div>
      {metadata?.about && <MessageText content={metadata.about} previews={false} className="line-clamp-3" />}
      <p className="flex gap-4 text-sm text-muted-foreground">
        {count(following, t('Following'))}
        {count(followers, t('Followers'))}
      </p>
    </div>
  );
}
