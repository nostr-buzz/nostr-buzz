import { ChevronRight, Loader2, Package, UserCheck, UserPlus } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { ProfileAvatar, ProfileEmojiText } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ToastAction } from '@/components/ui/toast';
import { useBlockedSet } from '@/hooks/useBlockList';
import { type ContactProfile, useContactProfiles } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useSetFollowing } from '@/hooks/useFollowActions';
import { useFollows } from '@/hooks/useFollows';
import { useToast } from '@/hooks/useToast';
import { displayName } from '@/lib/format';
import { locale, t, tf } from '@/lib/i18n';
import { listRoute, type PeopleList, peopleCount } from '@/lib/social/lists';
import { cn } from '@/lib/utils';

/** Faces shown on a pack's card. */
const FACES = 4;

const count = (value: number) => new Intl.NumberFormat(locale()).format(value);

type Profiles = ReadonlyMap<string, ContactProfile>;

/** A pack's first faces, overlapping. */
function FaceStack({ members, profiles, className }: { members: string[]; profiles: Profiles; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('flex shrink-0', className)}>
      {members.slice(0, FACES).map((pubkey, index) => {
        const profile = profiles.get(pubkey);
        return (
          <ProfileAvatar key={pubkey} pubkey={pubkey} metadata={profile?.metadata} emojiTags={profile?.emojiTags}
            className={cn('size-10 ring-2 ring-card', index > 0 && '-ms-3')} />
        );
      })}
    </span>
  );
}

/** The pack's cover picture, or a soft brand wash when it has none or it can't load. */
function PackCover({ pack, className }: { pack: PeopleList; className?: string }) {
  const wash = <span className="block size-full bg-gradient-to-br from-amber-200/80 via-amber-100/70 to-orange-200/80 dark:from-amber-500/25 dark:via-amber-400/10 dark:to-orange-500/25" />;
  return (
    <span aria-hidden="true" className={cn('block overflow-hidden bg-muted', className)}>
      {pack.image ? <BlobImage src={pack.image} className="size-full motion-reduce:[&_*]:animate-none" fallback={wash} /> : wash}
    </span>
  );
}

function PackCard({ pack, profiles, following }: { pack: PeopleList; profiles: Profiles; following: ReadonlySet<string> }) {
  const known = pack.members.filter((pubkey) => following.has(pubkey)).length;
  const author = profiles.get(pack.event.pubkey);
  return (
    <Link to={listRoute(pack.event.pubkey, pack.d, pack.kind)}
      className="group flex h-full flex-col overflow-hidden rounded-2xl border bg-card shadow-sm hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-shadow">
      <PackCover pack={pack} className="aspect-[5/2] w-full" />
      <span className="flex flex-1 flex-col px-4 pb-4">
        <FaceStack members={pack.members} profiles={profiles} className="-mt-5 mb-2" />
        <span dir="auto" className="truncate font-semibold group-hover:underline">{pack.title}</span>
        {pack.description && <span dir="auto" className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{pack.description}</span>}
        <span className="mt-auto flex flex-wrap gap-x-1 pt-2 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{peopleCount(pack.members.length)}</span>
          {known > 0 && <span>· {tf('You follow {n}', { n: count(known) })}</span>}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {t('By')}{' '}<bdi><ProfileEmojiText text={displayName(pack.event.pubkey, author?.metadata)} tags={author?.emojiTags} /></bdi>
        </span>
      </span>
    </Link>
  );
}

/** Packs as cards, with every face and author loaded in one request. */
export function PackGrid({ packs }: { packs: PeopleList[] }) {
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  const following = useMemo(() => new Set(follows.data), [follows.data]);
  const keys = useMemo(() => [...new Set(packs.flatMap((pack) => [pack.event.pubkey, ...pack.members.slice(0, FACES)]))], [packs]);
  const profiles = useContactProfiles(keys);
  const byPubkey = useMemo(() => new Map(profiles.data?.map((profile) => [profile.pubkey, profile])), [profiles.data]);
  return (
    <ul className="grid grid-cols-1 gap-3 px-4 sm:grid-cols-2 sm:px-6">
      {packs.map((pack) => (
        <li key={`${pack.kind}:${pack.event.pubkey}:${pack.d}`} className="min-w-0">
          <PackCard pack={pack} profiles={byPubkey} following={following} />
        </li>
      ))}
    </ul>
  );
}

export function PackGridSkeleton() {
  return (
    <div role="group" aria-busy="true" aria-label={t('Loading packs')} className="grid grid-cols-1 gap-3 px-4 sm:grid-cols-2 sm:px-6 motion-reduce:[&_*]:animate-none">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} aria-hidden="true" className="overflow-hidden rounded-2xl border bg-card">
          <Skeleton className="aspect-[5/2] w-full rounded-none" />
          <div className="space-y-2 p-4"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/2" /></div>
        </div>
      ))}
    </div>
  );
}

/**
 * Follow everyone in a pack or list with one change to the follow list. People already
 * followed, blocked people and you are skipped. A toast offers to take it back.
 */
export function FollowAllButton({ members, className }: { members: string[]; className?: string }) {
  const { user } = useCurrentUser();
  const follows = useFollows(user?.pubkey);
  const blocked = useBlockedSet();
  const { followAll, unfollowAll, pending } = useSetFollowing();
  const { toast } = useToast();
  if (!user) return null;

  const following = new Set(follows.data);
  const others = members.filter((pubkey) => pubkey !== user.pubkey && !blocked.has(pubkey));
  const missing = others.filter((pubkey) => !following.has(pubkey));
  if (!others.length) return null;
  if (!missing.length) {
    return (
      <Button variant="outline" disabled className={cn('rounded-full pointer-coarse:h-11', className)}>
        <UserCheck aria-hidden="true" /> {t('Following all')}
      </Button>
    );
  }

  const follow = () => followAll(missing, () => toast({
    title: missing.length === 1 ? t('Followed 1 person') : tf('Followed {n} people', { n: count(missing.length) }),
    action: <ToastAction altText={t('Undo')} onClick={() => unfollowAll(missing)}>{t('Undo')}</ToastAction>,
  }));
  return (
    <Button className={cn('rounded-full pointer-coarse:h-11', className)} disabled={pending || follows.isPending} onClick={follow}>
      {pending ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <UserPlus aria-hidden="true" />}
      {missing.length === others.length ? t('Follow all') : tf('Follow {n} more', { n: count(missing.length) })}
    </Button>
  );
}

/** The top of a pack's page: its cover, what it is about, and Follow all (or Join, for a visitor). */
export function PackHero({ pack }: { pack: PeopleList }) {
  const { user } = useCurrentUser();
  return (
    <section aria-label={t('About this pack')} className="border-b px-4 pt-4 pb-5 sm:px-6">
      {pack.image && <PackCover pack={pack} className="mb-4 aspect-[3/1] w-full rounded-2xl" />}
      {pack.description && <p dir="auto" className="mb-4 text-pretty wrap-anywhere">{pack.description}</p>}
      {user ? <FollowAllButton members={pack.members} className="w-full sm:w-auto" /> : (
        <div className="flex flex-wrap items-center gap-3">
          <LoginArea className="max-w-40" />
          <span className="text-sm text-muted-foreground">{t('Join to follow them all')}</span>
        </div>
      )}
    </section>
  );
}

/** A way into the follow packs, for pages about finding people. */
export function PacksEntry({ className }: { className?: string }) {
  return (
    <Link to="/social/packs"
      className={cn('group flex items-center gap-3 border-b px-4 py-3 hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6', className)}>
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/15 text-amber-800 dark:text-amber-300">
        <Package className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold group-hover:underline">{t('Follow packs')}</span>
        <span className="block truncate text-sm text-muted-foreground">{t('Follow a group of people in one tap')}</span>
      </span>
      <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground rtl:-scale-x-100" />
    </Link>
  );
}
