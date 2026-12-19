import { Heart, Repeat2 } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { FollowButton } from '@/components/social/FollowButton';
import { TrustBadge } from '@/components/social/TrustBadge';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import type { PostStats } from '@/hooks/useSocial';
import { locale, t } from '@/lib/i18n';

type View = 'reposts' | 'likes';

/** On an opened post: how many reposted and liked it, and who (each opens the list of people). */
export function EngagementSummary({ stats }: { stats: PostStats }) {
  const [view, setView] = useState<View | null>(null);
  const { user } = useCurrentUser();
  const groups = [
    { id: 'reposts' as const, people: stats.reposters, one: 'Repost', many: 'Reposts', title: 'Reposted by', icon: Repeat2, tone: 'text-emerald-500' },
    { id: 'likes' as const, people: stats.likers, one: 'Like', many: 'Likes', title: 'Liked by', icon: Heart, tone: 'fill-pink-500 text-pink-500' },
  ].filter(group => group.people.length > 0);
  if (!groups.length) return null;
  const open = groups.find(group => group.id === view);

  return (
    <>
      <div className="flex flex-wrap gap-x-5 border-b py-1 text-sm">
        {groups.map(group => (
          <button key={group.id} type="button" onClick={() => setView(group.id)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <group.icon aria-hidden="true" className={`size-4 ${group.tone}`} />
            <strong className="font-bold tabular-nums">{group.people.length.toLocaleString(locale())}</strong>
            <span className="text-muted-foreground">{t(group.people.length === 1 ? group.one : group.many)}</span>
          </button>
        ))}
      </div>
      <Dialog open={!!open} onOpenChange={(next) => { if (!next) setView(null); }}>
        <DialogContent flush className="max-h-[85dvh] gap-0 overflow-hidden sm:max-w-md">
          <DialogHeader className="border-b px-6 pt-6 pb-4">
            <DialogTitle>{open ? t(open.title) : ''}</DialogTitle>
          </DialogHeader>
          <DialogBody className="max-h-[60dvh]">
            <ul className="divide-y">
              {open?.people.map(pubkey => (
                <li key={pubkey} className="flex items-center gap-3 px-6 py-3">
                  <Link to={`/${nip19.npubEncode(pubkey)}`} onClick={() => setView(null)} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                    <UserAvatar pubkey={pubkey} className="size-10" />
                    <AuthorName pubkey={pubkey} className="min-w-0 truncate font-medium" />
                    <TrustBadge pubkey={pubkey} />
                  </Link>
                  {user && user.pubkey !== pubkey && <FollowButton pubkey={pubkey} icon={false} className="h-9 shrink-0 px-4" />}
                </li>
              ))}
            </ul>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
