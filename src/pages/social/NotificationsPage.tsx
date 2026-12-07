import { useSeoMeta } from '@unhead/react';
import { Award, Heart, MessageCircle, PhoneMissed, Repeat2, UserPlus, UserRound, Zap, type LucideIcon } from 'lucide-react';
import { Fragment, type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CustomEmojiText } from '@/components/CustomEmoji';
import { nip19 } from 'nostr-tools';

import { RelativeTime } from '@/components/RelativeTime';
import { AuthorName, ConversationAvatar, ConversationTitle, UserAvatar } from '@/components/chat/UserAvatar';
import { MessageText } from '@/components/chat/MessageText';
import { FeedEmpty } from '@/components/social/FeedList';
import { PostCard, PostSkeleton } from '@/components/social/PostCard';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { SocialHeader } from '@/components/social/SocialLayout';
import { Button } from '@/components/ui/button';
import { usePersonBadges } from '@/hooks/useBadges';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsBlocked } from '@/hooks/useBlockList';
import { type SocialNotification, useNote, useSocialNotifications } from '@/hooks/useSocial';
import { useMarkNotificationsSeen } from '@/hooks/useSocialSeen';
import { useVisibleReactionReads } from '@/hooks/useVisibleReactionReads';
import { isCallOffer } from '@/lib/calls/protocol';
import { conversationRoute } from '@/lib/dm/conversation';
import { badgeRoute } from '@/lib/social/badges';
import { EMOJI_PACK_KIND } from '@/lib/social/notificationTarget';
import { postRoute } from '@/lib/social/notes';

import { locale, t, tf } from '@/lib/i18n';
export default function NotificationsPage() {
  const { user } = useCurrentUser();
  const { items, isLoading } = useSocialNotifications();
  const markSeen = useMarkNotificationsSeen();
  const newestId = items[0]?.event.id;
  const [visibleCount, setVisibleCount] = useState(25);
  const [params] = useSearchParams();
  const zapsOnly = params.get('filter') === 'zaps';
  const elsewhere = useElsewhere(user?.pubkey);
  // One list, newest first: social activity, and what waits in Messages and Badges.
  const activity = useMemo(() => {
    const social: Entry[] = (zapsOnly ? items.filter(item => item.type === 'zap') : items).map(item => ({
      key: item.paymentHash ?? item.event.id,
      time: item.event.created_at,
      node: user ? <NotificationRow item={item} owner={user.pubkey} /> : null,
    }));
    return zapsOnly ? social : [...social, ...elsewhere].sort((a, b) => b.time - a.time);
  }, [items, zapsOnly, elsewhere, user]);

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
          <nav aria-label={t('Notification filters')} className="page-tabs px-4 pb-2 sm:px-6">
            {(['All', 'Zaps'] as const).map(label => {
              const active = (label === 'Zaps') === zapsOnly;
              return (
                <Link key={label} to={label === 'Zaps' ? '?filter=zaps' : '/social/notifications'}
                  aria-current={active ? 'page' : undefined} onClick={() => setVisibleCount(25)}>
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
        <FeedEmpty>{zapsOnly ? t('No incoming zaps yet.') : t('Nothing yet. Messages, likes, replies, follows, zaps and badges show up here.')}</FeedEmpty>
      ) : (
        <>
          {activity.slice(0, visibleCount).map(entry => <Fragment key={entry.key}>{entry.node}</Fragment>)}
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

interface Entry { key: string; time: number; node: ReactNode }

/** What waits outside Social: chats with unread messages or a missed call, and badges not yet looked at. */
function useElsewhere(owner: string | undefined): Entry[] {
  const { conversations, isMuted, isArchived } = useDM();
  const { pending } = usePersonBadges(owner);
  return useMemo(() => {
    if (!owner) return [];
    const chats = conversations
      .filter(c => c.unreadCount > 0 && !c.isRequest && !isMuted(c.id) && !isArchived(c.id))
      .map((conversation): Entry => {
        const last = conversation.lastMessage;
        const missed = !!last && last.pubkey !== owner && isCallOffer(last);
        return {
          key: `chat:${conversation.id}`,
          time: last?.created_at ?? conversation.lastActivity,
          node: (
            <ElsewhereRow icon={missed ? PhoneMissed : MessageCircle} iconClassName={missed ? 'text-red-500' : 'text-amber-500'}
              to={conversationRoute(conversation.id)} time={last?.created_at ?? conversation.lastActivity}
              avatar={<ConversationAvatar conversation={conversation} className="size-8" />}>
              <ConversationTitle conversation={conversation} className="font-bold" />{' '}
              {missed ? t('Missed call') : conversation.unreadCount === 1 ? t('1 new message') : tf('{n} new messages', { n: conversation.unreadCount.toLocaleString(locale()) })}
            </ElsewhereRow>
          ),
        };
      });
    const badges = pending.map((item): Entry => ({
      key: `badge:${item.award.event.id}`,
      time: item.award.event.created_at,
      node: (
        <ElsewhereRow icon={Award} iconClassName="text-amber-500" to={badgeRoute(item.badge)} time={item.award.event.created_at}
          avatar={<UserAvatar pubkey={item.badge.pubkey} className="size-8" />}>
          <AuthorName pubkey={item.badge.pubkey} className="font-bold" /> {t('gave you a badge')}
          <span dir="auto" className="mt-1 block truncate text-sm text-muted-foreground">{item.badge.name}</span>
        </ElsewhereRow>
      ),
    }));
    return [...chats, ...badges];
  }, [owner, conversations, isMuted, isArchived, pending]);
}

function ElsewhereRow({ icon: Icon, iconClassName, to, time, avatar, children }: {
  icon: LucideIcon; iconClassName: string; to: string; time: number; avatar: ReactNode; children: ReactNode;
}) {
  return (
    <div className="relative isolate flex gap-3 border-b px-4 py-3 transition-colors hover:bg-accent/30">
      <Icon className={`mt-1 size-7 shrink-0 ${iconClassName}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          {avatar}
          <RelativeTime seconds={time} className="text-sm text-muted-foreground" />
        </div>
        <p className="mt-1.5 text-[15px]">
          <Link to={to} className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring">
            {children}
          </Link>
        </p>
      </div>
    </div>
  );
}

const ACTION = {
  reply: { icon: MessageCircle, className: 'text-muted-foreground', text: 'commented on the article', article: 'commented on the article', pack: 'commented on the emoji pack' },
  like: { icon: Heart, className: 'fill-pink-500 text-pink-500', text: 'liked your post', article: 'liked your article', pack: 'liked your emoji pack' },
  repost: { icon: Repeat2, className: 'text-emerald-500', text: 'reposted your post', article: 'reposted your article', pack: 'reposted your emoji pack' },
  follow: { icon: UserPlus, className: 'text-sky-500', text: 'followed you' },
  zap: { icon: Zap, className: 'fill-amber-400 text-amber-500', text: 'zapped you', article: 'zapped you', pack: 'zapped your emoji pack' },
} as const;

function NotificationRow({ item, owner }: { item: SocialNotification; owner: string }) {
  const navigate = useNavigate();
  const target = useNote(item.addressTarget || item.type === 'reply' || item.type === 'mention' || item.type === 'follow' ? undefined : item.targetId);
  const hiddenPreview = useIsBlocked(target.data?.pubkey);
  const likeRowRef = useVisibleReactionReads<HTMLDivElement>(owner, item.type === 'like' ? [item.event.id] : undefined);

  if ((item.type === 'reply' && !item.addressTarget) || item.type === 'mention') return <PostCard event={item.event} />;

  const action = ACTION[item.type];
  const pack = item.addressTarget?.kind === EMOJI_PACK_KIND;
  const actionText = item.addressTarget && 'pack' in action ? (pack ? action.pack : action.article) : action.text;
  const reaction = item.type === 'like' && item.event.content.trim() !== '+' && item.event.content.trim();
  const selfZap = item.type === 'zap' && item.actor === owner;
  const reported = item.type === 'zap' && item.verified === false;
  const open = () => {
    if (item.addressTarget) navigate(item.addressTarget.path);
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
            : selfZap ? t(pack ? 'zapped your own emoji pack' : item.addressTarget ? 'zapped your own article' : item.targetId ? 'zapped your own post' : 'zapped yourself')
            : reaction ? <>{t('reacted with')} <CustomEmojiText text={reaction} tags={item.event.tags} /> {t(pack ? 'to your emoji pack' : item.addressTarget ? 'to your article' : 'to your post')}</>
            : t(actionText)}
          {item.sats !== undefined && <span className="font-bold text-amber-700 dark:text-amber-400"> · {item.sats.toLocaleString()} {item.sats === 1 ? t('sat') : t('sats')}</span>}
        </p>
        {item.comment && (item.type === 'reply'
          ? <MessageText content={item.comment} emojiTags={item.event.tags} previews={false} className="relative z-10 mt-1 text-[15px]" />
          : <p dir="auto" className="mt-1 whitespace-pre-wrap break-words text-[15px]">{item.comment}</p>)}
        {target.isLoading ? (
          // The post's first lines are on their way: keep their room so the list doesn't move.
          <div className="mt-1.5 space-y-1.5" aria-hidden="true">
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-2/3" />
          </div>
        ) : target.data && !hiddenPreview && (
          <MessageText content={target.data.content} emojiTags={target.data.tags} previews={false} className="mt-1 line-clamp-2 text-sm text-muted-foreground [&_a]:relative [&_a]:z-10 [&_button]:relative [&_button]:z-10" />
        )}
      </div>
    </div>
  );
}
