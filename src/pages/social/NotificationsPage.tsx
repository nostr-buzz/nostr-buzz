import { useSeoMeta } from '@unhead/react';
import { Heart, MessageCircle, Repeat2, UserPlus, UserRound, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CustomEmojiText } from '@/components/CustomEmoji';
import { nip19 } from 'nostr-tools';

import { RelativeTime } from '@/components/RelativeTime';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { MessageText } from '@/components/chat/MessageText';
import { FeedEmpty } from '@/components/social/FeedList';
import { PostCard, PostSkeleton } from '@/components/social/PostCard';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useIsBlocked } from '@/hooks/useBlockList';
import { type SocialNotification, useNote, useSocialNotifications } from '@/hooks/useSocial';
import { useMarkNotificationsSeen } from '@/hooks/useSocialSeen';
import { useVisibleReactionReads } from '@/hooks/useVisibleReactionReads';
import { postRoute } from '@/lib/social/notes';

import { t } from '@/lib/i18n';
export default function NotificationsPage() {
  const { user } = useCurrentUser();
  const { items, isLoading } = useSocialNotifications();
  const markSeen = useMarkNotificationsSeen();
  const newestId = items[0]?.event.id;
  const [visibleCount, setVisibleCount] = useState(25);
  const [params] = useSearchParams();
  const zapsOnly = params.get('filter') === 'zaps';
  const activity = zapsOnly ? items.filter(item => item.type === 'zap') : items;

  useSeoMeta({ title: t('Notifications · nostr.buzz') });

  // Keep the page-open behavior for non-reactions. Likes are read as their rows become visible.
  useEffect(() => {
    markSeen();
  }, [markSeen, newestId]);

  return (
    <>
      <SocialHeader>
        <h1 className="flex h-14 items-center px-4 font-display text-xl font-bold">{t('Notifications')}</h1>
        {user && (
          <nav aria-label={t('Notification filters')} className="flex">
            {(['All', 'Zaps'] as const).map(label => {
              const active = (label === 'Zaps') === zapsOnly;
              return (
                <Link key={label} to={label === 'Zaps' ? '?filter=zaps' : '/social/notifications'}
                  aria-current={active ? 'page' : undefined} onClick={() => setVisibleCount(25)}
                  className="social-filter-link flex-1">
                  {t(label)}
                </Link>
              );
            })}
          </nav>
        )}
      </SocialHeader>
      {!user ? (
        <FeedEmpty>{t('Join to see who likes, reposts and replies to your posts.')}</FeedEmpty>
      ) : isLoading && activity.length === 0 ? (
        Array.from({ length: 5 }, (_, index) => <PostSkeleton key={index} />)
      ) : activity.length === 0 ? (
        <FeedEmpty>{zapsOnly ? t('No incoming zaps yet.') : t('Nothing yet. Likes, replies, follows and zaps show up here.')}</FeedEmpty>
      ) : (
        <>
          {activity.slice(0, visibleCount).map(item => <NotificationRow key={item.paymentHash ?? item.event.id} item={item} owner={user.pubkey} />)}
          {visibleCount < activity.length && (
            <div className="flex justify-center py-4">
              <Button variant="outline" className="rounded-full" onClick={() => setVisibleCount(count => count + 25)}>{t('Show more')}</Button>
            </div>
          )}
        </>
      )}
    </>
  );
}

const ACTION = {
  reply: { icon: MessageCircle, className: 'text-muted-foreground', text: 'commented on the article' },
  like: { icon: Heart, className: 'fill-pink-500 text-pink-500', text: 'liked your post' },
  repost: { icon: Repeat2, className: 'text-emerald-500', text: 'reposted your post' },
  follow: { icon: UserPlus, className: 'text-sky-500', text: 'followed you' },
  zap: { icon: Zap, className: 'fill-amber-400 text-amber-500', text: 'zapped you' },
} as const;

function NotificationRow({ item, owner }: { item: SocialNotification; owner: string }) {
  const navigate = useNavigate();
  const target = useNote(item.articlePath || item.type === 'reply' || item.type === 'mention' || item.type === 'follow' ? undefined : item.targetId);
  const hiddenPreview = useIsBlocked(target.data?.pubkey);
  const likeRowRef = useVisibleReactionReads<HTMLDivElement>(owner, item.type === 'like' ? [item.event.id] : undefined);

  if ((item.type === 'reply' && !item.articlePath) || item.type === 'mention') return <PostCard event={item.event} />;

  const action = ACTION[item.type];
  const reaction = item.type === 'like' && item.event.content.trim() !== '+' && item.event.content.trim();
  const selfZap = item.type === 'zap' && item.actor === owner;
  const reported = item.type === 'zap' && item.verified === false;
  const open = () => {
    if (item.articlePath) navigate(item.articlePath);
    else if (target.data) navigate(postRoute(target.data));
    else if (item.targetId) navigate(`/${nip19.neventEncode({ id: item.targetId })}`);
    else if (item.anonymous) navigate('/wallet');
    else navigate(`/${nip19.npubEncode(item.actor)}`);
  };

  return (
    <div ref={item.type === 'like' ? likeRowRef : undefined} className="relative isolate flex gap-3 border-b px-4 py-3 transition-colors hover:bg-accent/30">
      <action.icon className={`mt-1 size-7 shrink-0 ${action.className}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          {item.anonymous ? (
            <span className="grid size-8 place-items-center rounded-full bg-muted"><UserRound aria-hidden="true" className="size-4" /></span>
          ) : (
            <Link to={`/${nip19.npubEncode(item.actor)}`} aria-label={t('Open sender profile')} className="relative z-10 rounded-full">
              <UserAvatar pubkey={item.actor} className="size-8" />
            </Link>
          )}
          <div className="flex items-center gap-2">
            <button type="button" role="link" aria-label={t('Open notification')} onClick={open}
              className="absolute inset-0 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" />
            <RelativeTime seconds={item.event.created_at} className="relative z-10 text-sm text-muted-foreground" />
            {!item.anonymous && <SocialBlockMenu pubkey={item.actor} />}
          </div>
        </div>
        <p className="mt-1.5 text-[15px]">
          {item.anonymous ? <strong>{t('Anonymous')}</strong> : selfZap ? <strong>{t('You')}</strong> : <AuthorName pubkey={item.actor} className="font-bold" />}{' '}
          {reported ? <span className="text-muted-foreground" title={t('This signed public receipt could not be confirmed with the recipient’s current wallet.')}>{t('· Reported zap')}</span>
            : selfZap ? t(item.articlePath ? 'zapped your own article' : item.targetId ? 'zapped your own post' : 'zapped yourself')
            : reaction ? <>{t('reacted with')} <CustomEmojiText text={reaction} tags={item.event.tags} /> {t(item.articlePath ? 'to your article' : 'to your post')}</>
            : t(item.articlePath ? action.text.replace('your post', 'your article') : action.text)}
          {item.sats !== undefined && <span className="font-bold text-amber-700 dark:text-amber-400"> · {item.sats.toLocaleString()} {item.sats === 1 ? t('sat') : t('sats')}</span>}
        </p>
        {item.comment && (item.type === 'reply'
          ? <MessageText content={item.comment} emojiTags={item.event.tags} previews={false} className="relative z-10 mt-1 text-[15px]" />
          : <p dir="auto" className="mt-1 whitespace-pre-wrap break-words text-[15px]">{item.comment}</p>)}
        {target.data && !hiddenPreview && (
          <MessageText content={target.data.content} emojiTags={target.data.tags} previews={false} className="mt-1 line-clamp-2 text-sm text-muted-foreground [&_a]:relative [&_a]:z-10 [&_button]:relative [&_button]:z-10" />
        )}
      </div>
    </div>
  );
}
