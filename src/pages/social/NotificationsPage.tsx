import { useSeoMeta } from '@unhead/react';
import { Heart, Repeat2, UserRound, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { nip19 } from 'nostr-tools';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { MessageText } from '@/components/chat/MessageText';
import { FeedEmpty } from '@/components/social/FeedList';
import { PostCard, PostSkeleton } from '@/components/social/PostCard';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type SocialNotification, useNote, useSocialNotifications } from '@/hooks/useSocial';
import { useMarkNotificationsSeen } from '@/hooks/useSocialSeen';
import { postRoute, timeAgo } from '@/lib/social/notes';
import { cn } from '@/lib/utils';

export default function NotificationsPage() {
  const { user } = useCurrentUser();
  const { items, isLoading } = useSocialNotifications();
  const markSeen = useMarkNotificationsSeen();
  const newestId = items[0]?.event.id;
  const [visibleCount, setVisibleCount] = useState(25);
  const [params] = useSearchParams();
  const zapsOnly = params.get('filter') === 'zaps';
  const activity = zapsOnly ? items.filter(item => item.type === 'zap') : items;

  useSeoMeta({ title: 'Notifications · nostr.buzz' });

  // Opening the page counts as seeing everything up to now (and again when new ones arrive while open).
  useEffect(() => {
    markSeen();
  }, [markSeen, newestId]);

  return (
    <>
      <SocialHeader>
        <h1 className="flex h-14 items-center px-4 font-display text-xl font-bold">Notifications</h1>
        {user && (
          <nav aria-label="Notification filters" className="flex">
            {(['All', 'Zaps'] as const).map(label => {
              const active = (label === 'Zaps') === zapsOnly;
              return (
                <Link key={label} to={label === 'Zaps' ? '?filter=zaps' : '/social/notifications'}
                  aria-current={active ? 'page' : undefined} onClick={() => setVisibleCount(25)}
                  className="flex flex-1 justify-center hover:bg-accent/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <span className={cn('border-b-4 px-1 py-3 text-sm font-semibold', active ? 'border-primary' : 'border-transparent text-muted-foreground')}>{label}</span>
                </Link>
              );
            })}
          </nav>
        )}
      </SocialHeader>
      {!user ? (
        <FeedEmpty>Join to see who likes, reposts and replies to your posts.</FeedEmpty>
      ) : isLoading && activity.length === 0 ? (
        Array.from({ length: 5 }, (_, index) => <PostSkeleton key={index} />)
      ) : activity.length === 0 ? (
        <FeedEmpty>{zapsOnly ? 'No incoming zaps yet.' : 'Nothing yet. Likes, replies, reposts and zaps will show up here.'}</FeedEmpty>
      ) : (
        <>
          {activity.slice(0, visibleCount).map(item => <NotificationRow key={item.paymentHash ?? item.event.id} item={item} owner={user.pubkey} />)}
          {visibleCount < activity.length && (
            <div className="flex justify-center py-4">
              <Button variant="outline" className="rounded-full" onClick={() => setVisibleCount(count => count + 25)}>Show more</Button>
            </div>
          )}
        </>
      )}
    </>
  );
}

const ACTION = {
  like: { icon: Heart, className: 'fill-pink-500 text-pink-500', text: 'liked your post' },
  repost: { icon: Repeat2, className: 'text-emerald-500', text: 'reposted your post' },
  zap: { icon: Zap, className: 'fill-amber-400 text-amber-500', text: 'zapped you' },
} as const;

function NotificationRow({ item, owner }: { item: SocialNotification; owner: string }) {
  const navigate = useNavigate();
  const target = useNote(item.type === 'reply' || item.type === 'mention' ? undefined : item.targetId);

  if (item.type === 'reply' || item.type === 'mention') return <PostCard event={item.event} />;

  const action = ACTION[item.type];
  const selfZap = item.type === 'zap' && item.actor === owner;
  const reported = item.type === 'zap' && item.verified === false;
  const open = () => {
    if (target.data) navigate(postRoute(target.data));
    else if (item.targetId) navigate(`/${nip19.neventEncode({ id: item.targetId })}`);
    else if (item.anonymous) navigate('/wallet');
    else navigate(`/${nip19.npubEncode(item.actor)}`);
  };

  return (
    <div
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={(event) => event.key === 'Enter' && event.currentTarget === event.target && open()}
      className="flex cursor-pointer gap-3 border-b px-4 py-3 transition-colors hover:bg-accent/30"
    >
      <action.icon className={`mt-1 size-7 shrink-0 ${action.className}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          {item.anonymous ? (
            <span className="grid size-8 place-items-center rounded-full bg-muted"><UserRound aria-hidden="true" className="size-4" /></span>
          ) : (
            <Link to={`/${nip19.npubEncode(item.actor)}`} aria-label="Open sender profile" onClick={(event) => event.stopPropagation()} className="rounded-full">
              <UserAvatar pubkey={item.actor} className="size-8" />
            </Link>
          )}
          <span className="text-sm text-muted-foreground">{timeAgo(item.event.created_at)}</span>
        </div>
        <p className="mt-1.5 text-[15px]">
          {item.anonymous ? <strong>Anonymous</strong> : selfZap ? <strong>You</strong> : <AuthorName pubkey={item.actor} className="font-bold" />}{' '}
          {reported ? <span className="text-muted-foreground" title="This signed public receipt could not be confirmed with the recipient’s current wallet.">· Reported zap</span>
            : selfZap ? (item.targetId ? 'zapped your own post' : 'zapped yourself') : action.text}
          {item.sats !== undefined && <span className="font-bold text-amber-700 dark:text-amber-400"> · {item.sats.toLocaleString()} {item.sats === 1 ? 'sat' : 'sats'}</span>}
        </p>
        {item.comment && <p dir="auto" className="mt-1 whitespace-pre-wrap break-words text-[15px]">{item.comment}</p>}
        {target.data && (
          <MessageText content={target.data.content} previews={false} className="mt-1 line-clamp-2 text-sm text-muted-foreground" />
        )}
      </div>
    </div>
  );
}
