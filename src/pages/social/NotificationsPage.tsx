import { useSeoMeta } from '@unhead/react';
import { Heart, Repeat2, Zap } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { nip19 } from 'nostr-tools';

import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { MessageText } from '@/components/chat/MessageText';
import { FeedEmpty } from '@/components/social/FeedList';
import { PostCard, PostSkeleton } from '@/components/social/PostCard';
import { SocialHeader } from '@/components/social/SocialLayout';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type SocialNotification, useNote, useSocialNotifications } from '@/hooks/useSocial';
import { useMarkNotificationsSeen } from '@/hooks/useSocialSeen';
import { postRoute, timeAgo } from '@/lib/social/notes';

export default function NotificationsPage() {
  const { user } = useCurrentUser();
  const { items, isLoading } = useSocialNotifications();
  const markSeen = useMarkNotificationsSeen();

  useSeoMeta({ title: 'Notifications · nostr.buzz' });

  // Opening the page counts as seeing everything up to now (and again when new ones arrive while open).
  useEffect(() => {
    markSeen();
  }, [markSeen, items.length]);

  return (
    <>
      <SocialHeader>
        <h1 className="flex h-14 items-center px-4 font-display text-xl font-bold">Notifications</h1>
      </SocialHeader>
      {!user ? (
        <FeedEmpty>Join to see who likes, reposts and replies to your posts.</FeedEmpty>
      ) : isLoading ? (
        Array.from({ length: 5 }, (_, index) => <PostSkeleton key={index} />)
      ) : items.length === 0 ? (
        <FeedEmpty>Nothing yet. Likes, replies, reposts and zaps will show up here.</FeedEmpty>
      ) : (
        items.map((item) => <NotificationRow key={item.event.id} item={item} />)
      )}
    </>
  );
}

const ACTION = {
  like: { icon: Heart, className: 'fill-pink-500 text-pink-500', text: 'liked your post' },
  repost: { icon: Repeat2, className: 'text-emerald-500', text: 'reposted your post' },
  zap: { icon: Zap, className: 'fill-amber-400 text-amber-500', text: 'zapped you' },
} as const;

function NotificationRow({ item }: { item: SocialNotification }) {
  const navigate = useNavigate();
  const target = useNote(item.type === 'reply' || item.type === 'mention' ? undefined : item.targetId);

  if (item.type === 'reply' || item.type === 'mention') return <PostCard event={item.event} />;

  const action = ACTION[item.type];
  const open = () => {
    if (target.data) navigate(postRoute(target.data));
    else navigate(`/${nip19.npubEncode(item.actor)}`);
  };

  return (
    <div
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={(event) => event.key === 'Enter' && open()}
      className="flex cursor-pointer gap-3 border-b px-4 py-3 transition-colors hover:bg-accent/30"
    >
      <action.icon className={`mt-1 size-7 shrink-0 ${action.className}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <Link to={`/${nip19.npubEncode(item.actor)}`} onClick={(event) => event.stopPropagation()} className="rounded-full">
            <UserAvatar pubkey={item.actor} className="size-8" />
          </Link>
          <span className="text-sm text-muted-foreground">{timeAgo(item.event.created_at)}</span>
        </div>
        <p className="mt-1.5 text-[15px]">
          <AuthorName pubkey={item.actor} className="font-bold" /> {action.text}
          {item.type === 'zap' && item.sats ? <span className="font-bold text-amber-600 dark:text-amber-400"> ⚡ {item.sats.toLocaleString()} sats</span> : null}
        </p>
        {target.data && (
          <MessageText content={target.data.content} previews={false} className="mt-1 line-clamp-2 text-sm text-muted-foreground" />
        )}
      </div>
    </div>
  );
}
