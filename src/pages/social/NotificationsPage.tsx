import { ScrollArea } from '@/components/ui/scroll-area';
import { useSeoMeta } from '@unhead/react';
import { AtSign, Award, Check, CheckCheck, Heart, HeartHandshake, MessageCircle, PhoneMissed, Repeat2, UserPlus, UserRound, UsersRound, Zap, type LucideIcon } from 'lucide-react';
import { Fragment, type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CustomEmojiText } from '@/components/CustomEmoji';
import { nip19 } from 'nostr-tools';

import { FeedSkeleton, NotificationRowsSkeleton } from '@/components/loading/ContentSkeletons';
import { RelativeTime } from '@/components/RelativeTime';
import { AuthorName, ConversationAvatar, ConversationTitle, UserAvatar } from '@/components/chat/UserAvatar';
import { MessageText } from '@/components/chat/MessageText';
import { FeedEmpty } from '@/components/social/FeedList';
import { PostCard } from '@/components/social/PostCard';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { SocialHeader } from '@/components/social/SocialLayout';
import { SpamFold } from '@/components/social/SpamFold';
import { TrustBadge } from '@/components/social/TrustBadge';
import { ZapTierMark } from '@/components/social/ZapTierPicker';
import { Button } from '@/components/ui/button';
import { usePersonBadges } from '@/hooks/useBadges';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useFollows } from '@/hooks/useFollows';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsBlocked } from '@/hooks/useBlockList';
import { type NotificationType, type SocialNotification, useNote, useSocialNotifications } from '@/hooks/useSocial';
import { useMarkAllNotificationsRead, useMarkNotificationsSeen } from '@/hooks/useSocialSeen';
import { useMySubscriptions } from '@/hooks/useSubscriptions';
import { useVisibleReactionReads } from '@/hooks/useVisibleReactionReads';
import { isCallOffer } from '@/lib/calls/protocol';
import { conversationRoute } from '@/lib/dm/conversation';
import { nowSeconds } from '@/lib/dm/nip17';
import { badgeRoute } from '@/lib/social/badges';
import { EMOJI_PACK_KIND } from '@/lib/social/notificationTarget';
import { postRoute } from '@/lib/social/notes';
import { formatDay, isDue, RENEW_AHEAD } from '@/lib/social/subscriptions';
import { cn } from '@/lib/utils';

import { locale, t, tf } from '@/lib/i18n';
type FilterId = 'all' | 'mentions' | 'likes' | 'reposts' | 'followers' | 'zaps';

/** The kinds of activity one can narrow the list to. The address keeps the choice (`?filter=`). */
const FILTERS: { id: FilterId; label: string; icon?: LucideIcon; iconClassName?: string; types?: readonly NotificationType[]; empty: string }[] = [
  { id: 'all', label: 'All', empty: 'Nothing yet. Messages, likes, replies, follows, zaps and badges show up here.' },
  { id: 'mentions', label: 'Mentions', icon: AtSign, iconClassName: 'text-violet-500', types: ['mention', 'reply'], empty: 'No mentions or replies yet.' },
  { id: 'likes', label: 'Likes', icon: Heart, iconClassName: 'fill-pink-500 text-pink-500', types: ['like'], empty: 'No likes yet.' },
  { id: 'reposts', label: 'Reposts', icon: Repeat2, iconClassName: 'text-emerald-500', types: ['repost'], empty: 'No reposts yet.' },
  { id: 'followers', label: 'Followers', icon: UserPlus, iconClassName: 'text-sky-500', types: ['follow'], empty: 'No new followers yet.' },
  { id: 'zaps', label: 'Zaps', icon: Zap, iconClassName: 'fill-amber-400 text-amber-500', types: ['zap'], empty: 'No incoming zaps yet.' },
];

export default function NotificationsPage() {
  const { user } = useCurrentUser();
  const { items: kept, filtered, checking, isLoading } = useSocialNotifications();
  // What the spam filter folded away, shown again on request.
  const [showFiltered, setShowFiltered] = useState(false);
  const items = useMemo(() => showFiltered && filtered.length
    ? [...kept, ...filtered].sort((a, b) => b.event.created_at - a.event.created_at)
    : kept, [showFiltered, kept, filtered]);
  const markSeen = useMarkNotificationsSeen();
  const { unread, markAllRead } = useMarkAllNotificationsRead();
  const newestId = items[0]?.event.id;
  const [visibleCount, setVisibleCount] = useState(25);
  const [params] = useSearchParams();
  const filter = FILTERS.find(option => option.id === params.get('filter')) ?? FILTERS[0];
  // A view choice for this device: only activity from people one follows.
  const [followsOnly, setFollowsOnly] = useLocalStorage('nostr:notifications-follows-only', false);
  const follows = useFollows(user?.pubkey);
  const elsewhere = useElsewhere(user?.pubkey);
  // One list, newest first: social activity, and (under All) what waits in Messages and Badges.
  const activity = useMemo(() => {
    const following = new Set(follows.data);
    const social: Entry[] = items
      .filter(item => !filter.types || filter.types.includes(item.type))
      .filter(item => !followsOnly || (!item.anonymous && following.has(item.actor)))
      .map(item => ({
        key: item.paymentHash ?? item.event.id,
        time: item.event.created_at,
        node: user ? <NotificationRow item={item} owner={user.pubkey} /> : null,
      }));
    return filter.types ? social : [...social, ...elsewhere].sort((a, b) => b.time - a.time);
  }, [items, filter, followsOnly, follows.data, elsewhere, user]);
  const folded = followsOnly ? 0 : filtered.filter(item => !filter.types || filter.types.includes(item.type)).length;
  const fold = <SpamFold count={folded} open={showFiltered} checking={checking} onToggle={() => setShowFiltered(open => !open)} />;

  useSeoMeta({ title: t('Notifications · nostr.buzz') });

  // Keep the page-open behavior for non-reactions. Likes are read as their rows become visible.
  useEffect(() => {
    markSeen();
  }, [markSeen, newestId]);

  return (
    <>
      <SocialHeader>
        <div className="flex min-h-14 items-center ps-4 sm:ps-6">
          <h1 className="min-w-0 font-display text-xl font-bold wrap-anywhere">{t('Notifications')}</h1>
        </div>
        {user && (
          <ScrollArea asChild axis="x">
            <nav aria-label={t('Notification filters')}
              className="flex gap-2 px-4 pb-3 sm:px-6">
              {FILTERS.map(option => {
                const active = option.id === filter.id;
                return (
                  <Link key={option.id} to={option.id === 'all' ? '/social/notifications' : `?filter=${option.id}`} replace
                    aria-current={active ? 'page' : undefined} onClick={() => setVisibleCount(25)}
                    className={cn('inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors pointer-coarse:h-11',
                      active ? 'border-foreground bg-foreground text-background' : 'border-transparent bg-muted/60 text-muted-foreground hover:bg-accent hover:text-foreground')}>
                    {option.icon && <option.icon aria-hidden="true" className={cn('size-4', option.iconClassName)} />}
                    {t(option.label)}
                  </Link>
                );
              })}
            </nav>
          </ScrollArea>
        )}
      </SocialHeader>
      {user && (
        <div role="group" aria-label={t('Notifications')}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-4 py-2 sm:px-6">
          <button type="button" aria-pressed={followsOnly} onClick={() => { setFollowsOnly(!followsOnly); setVisibleCount(25); }}
            className={cn('inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border px-3.5 text-start text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors',
              followsOnly ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
            {followsOnly ? <Check aria-hidden="true" className="size-4 shrink-0" /> : <UsersRound aria-hidden="true" className="size-4 shrink-0" />}
            {t('People I follow')}
          </button>
          <button type="button" onClick={() => void markAllRead()} disabled={unread === 0}
            className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full px-2.5 text-start text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 motion-safe:transition-colors">
            <CheckCheck aria-hidden="true" className="size-4 shrink-0" />
            {t('Mark all as read')}
          </button>
        </div>
      )}
      {!user ? (
        <FeedEmpty>{t('Join to see who likes, reposts and replies to your posts.')}</FeedEmpty>
      ) : (isLoading || (followsOnly && follows.isPending)) && activity.length === 0 ? (
        filter.id === 'mentions' ? <FeedSkeleton /> : <NotificationRowsSkeleton />
      ) : activity.length === 0 ? (
        <>
          <FeedEmpty>
            <p>{followsOnly ? t('Nothing from people you follow yet.') : t(filter.empty)}</p>
            {followsOnly && (
              <Button variant="outline" className="mt-4 rounded-full" onClick={() => setFollowsOnly(false)}>{t('Show everyone')}</Button>
            )}
          </FeedEmpty>
          {fold}
        </>
      ) : (
        <>
          {activity.slice(0, visibleCount).map(entry => <Fragment key={entry.key}>{entry.node}</Fragment>)}
          {visibleCount < activity.length ? (
            <div className="flex justify-center py-4">
              <Button variant="outline" className="rounded-full" onClick={() => setVisibleCount(count => count + 25)}>{t('Show more')}</Button>
            </div>
          ) : fold}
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
  const subscriptions = useMySubscriptions(!!owner);
  return useMemo(() => {
    if (!owner) return [];
    const now = nowSeconds();
    // A subscription that needs paying (the wallet renews it on its own when it can).
    const renewals = (subscriptions.data ?? [])
      .filter(member => member.offered && member.paidUntil > 0 && isDue(member, now) && now - member.paidUntil < 30 * 86_400)
      .map((member): Entry => {
        const time = Math.min(now, member.paidUntil - RENEW_AHEAD);
        return {
          key: `subscription:${member.subscription.id}:${member.paidUntil}`,
          time,
          node: (
            <ElsewhereRow icon={HeartHandshake} iconClassName="text-amber-500" to={`/${nip19.npubEncode(member.creator)}`} time={time}
              avatar={<UserAvatar pubkey={member.creator} className="size-8" />}>
              <AuthorName pubkey={member.creator} className="font-bold" />{': '}
              {member.paidUntil > now ? tf('subscription ends {date}', { date: formatDay(member.paidUntil) }) : t('subscription ended')}
              <span className="mt-1 block text-sm text-muted-foreground">{tf('Pay {sats} sats to renew', { sats: member.subscription.sats.toLocaleString(locale()) })}</span>
            </ElsewhereRow>
          ),
        };
      });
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
    return [...chats, ...badges, ...renewals];
  }, [owner, conversations, isMuted, isArchived, pending, subscriptions.data]);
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
      {item.type === 'zap'
        ? <ZapTierMark sats={item.sats} className="mt-0.5 size-8 rounded-[10px] shadow-md" iconClassName="size-4" />
        : <action.icon className={`mt-1 size-7 shrink-0 ${action.className}`} aria-hidden="true" />}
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
          {item.type === 'follow' && <TrustBadge pubkey={item.actor} className="relative z-10 ms-1.5 align-middle" />}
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
