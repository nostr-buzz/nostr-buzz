import type { ReactNode } from 'react';
import { decode } from 'nostr-tools/nip19';
import { useLocation } from 'react-router-dom';

import {
  ArticleListSkeleton, LoadingRows as Rows, ChatListSkeleton, EmojiPackSkeleton, EventsSkeleton, GroupChatSkeleton, MarketSkeleton,
  ComposerSkeleton, FeedSkeleton, MessagesSkeleton, NotificationRowsSkeleton, PackGridSkeleton, PhotoSkeleton, ReaderSkeleton,
  ReportSkeleton, StreamCardsSkeleton, SubscriptionSkeleton, TransactionSkeleton,
} from '@/components/loading/ContentSkeletons';
import { PageHeader } from '@/components/PageHeader';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { t } from '@/lib/i18n';
import { pathKey } from '@/lib/keptPages';
import { addressOf } from '@/lib/profilePath';
import { cn } from '@/lib/utils';

function Toolbar({ tabs = false }: { tabs?: boolean }) {
  return <PageHeader className="border-b bg-card pt-[env(safe-area-inset-top)]">
    <div className="mx-auto flex h-14 items-center gap-3 px-4">
      <Skeleton className="me-auto h-5 w-28" />
      <Skeleton className="size-10 rounded-full" /><Skeleton className="size-10 rounded-full" />
    </div>
    {tabs && <div className="flex h-10 items-center gap-6 px-4">
      <Skeleton className="h-4 w-16" /><Skeleton className="h-4 w-20" /><Skeleton className="h-4 w-16" />
    </div>}
  </PageHeader>;
}

function CenterCard({ video = false }: { video?: boolean }) {
  return <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-6 py-10">
    <Skeleton className={video ? 'aspect-video w-full rounded-2xl' : 'size-20 rounded-2xl'} />
    <Skeleton className="h-6 w-2/3" /><Skeleton className="h-4 w-1/2" /><Skeleton className="mt-2 h-11 w-full rounded-full" />
  </div>;
}

function Conversation() {
  return <div className="chat-wallpaper flex h-full min-h-0 flex-col overflow-hidden">
    <div className="app-bar gap-1.5 border-b bg-background px-2 md:gap-2 md:px-4">
      <Skeleton className="size-10 shrink-0 rounded-full md:hidden" />
      <div className="flex min-w-0 flex-1 items-center gap-3 p-1">
        <Skeleton className="size-10 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1 space-y-1"><Skeleton className="h-4 w-2/5" /><Skeleton className="h-3 w-3/5" /></div>
      </div>
      <Skeleton className="size-10 rounded-full" /><Skeleton className="size-10 rounded-full" />
    </div>
    <div className="flex min-h-0 flex-1 flex-col justify-end overflow-clip pb-3"><MessagesSkeleton /></div>
    <ComposerSkeleton />
  </div>;
}

function Messenger({ chat, shell }: { chat: boolean; shell: boolean }) {
  if (chat && !shell) return <Conversation />;
  return <div className="flex h-full min-h-0">
    <div className={cn('min-h-0 w-full flex-col overflow-clip bg-background md:flex md:w-[clamp(19rem,32vw,25rem)] md:border-e', chat ? 'hidden' : 'flex')}>
      <div className="app-bar justify-between px-3"><Skeleton className="h-7 w-28" /><Skeleton className="size-10 rounded-full" /></div>
      <div className="px-3 pb-2"><Skeleton className="h-10 rounded-full" /></div>
      <div className="flex shrink-0 px-3 pb-2">{[0, 1].map(tab => <div key={tab} className="grid h-11 flex-1 place-items-center"><Skeleton className="h-4 w-16" /></div>)}</div>
      <div className="min-h-0 flex-1 overflow-clip px-2"><ChatListSkeleton /></div>
    </div>
    <div className={cn('min-w-0 flex-1', !chat && 'hidden md:grid md:place-items-center')}>
      {chat ? <Conversation /> : <CenterCard />}
    </div>
  </div>;
}

function More() {
  return <div className="mx-auto max-w-5xl"><Toolbar />
    <div className="grid grid-cols-2 gap-3 px-4 py-4 md:grid-cols-4 md:gap-4 md:px-8">
      {Array.from({ length: 8 }, (_, i) => <div key={i} className="flex min-h-28 flex-col justify-between rounded-3xl border bg-card p-4">
        <Skeleton className="h-5 w-1/2" /><Skeleton className="size-9 rounded-xl" />
      </div>)}
    </div>
    <div className="grid gap-6 px-4 md:grid-cols-2 md:px-8"><Rows count={4} /><Rows count={4} /></div>
  </div>;
}

function Settings() {
  return <div className="space-y-6 px-4 py-6">
    <Skeleton className="h-8 w-32" />
    <div className="rounded-2xl border p-4"><div className="flex items-center gap-4">
      <Skeleton className="size-14 rounded-full" /><Skeleton className="h-5 w-36" />
    </div></div>
    {[0, 1].map(group => <div key={group} className="space-y-2">
      <Skeleton className="h-5 w-28" /><div className="divide-y rounded-2xl border">
        {[0, 1, 2].map(row => <div key={row} className="flex items-center justify-between p-4">
          <Skeleton className="h-4 w-2/5" /><Skeleton className="h-6 w-10 rounded-full" />
        </div>)}
      </div>
    </div>)}
  </div>;
}

function Wallet() {
  return <div className="space-y-5 p-4 sm:p-6">
    <Skeleton className="h-12 w-full rounded-full" />
    <div className="space-y-4 rounded-3xl border p-6"><Skeleton className="h-4 w-20" /><Skeleton className="h-10 w-40" /></div>
    <div className="grid grid-cols-2 gap-3"><Skeleton className="h-12 rounded-full" /><Skeleton className="h-12 rounded-full" /></div>
    <Skeleton className="h-5 w-32" /><TransactionSkeleton />
  </div>;
}

function Meeting() {
  return <div className="space-y-6 px-4 py-6 sm:px-6">
    <div className="flex flex-col items-center gap-3"><Skeleton className="size-16 rounded-2xl" />
      <Skeleton className="h-8 w-56" /><Skeleton className="h-4 w-3/5" /></div>
    <Skeleton className="h-12 rounded-2xl" />
    <div className="space-y-5 rounded-3xl border p-5"><Skeleton className="h-5 w-32" />
      <Skeleton className="h-11 w-full" /><Skeleton className="h-11 w-full rounded-full" /></div>
  </div>;
}

function Profile() {
  return <><Skeleton className="aspect-[3/1] rounded-none" />
    <div className="space-y-3 px-4 pb-6"><Skeleton className="relative -mt-10 size-20 rounded-full ring-4 ring-background sm:-mt-16 sm:size-32" />
      <Skeleton className="h-6 w-40" /><Skeleton className="h-4 w-32" /><Skeleton className="h-4 w-2/3" /></div><FeedSkeleton /></>;
}

function permalink(identifier: string, params: URLSearchParams): ReactNode {
  const people = ['following', 'followers'].includes(params.get('list') ?? '');
  if (addressOf(identifier)) return people ? <Rows round /> : <Profile />;
  try {
    const event = decode(identifier);
    if (event.type === 'npub' || event.type === 'nprofile') {
      return people ? <Rows round /> : <Profile />;
    }
    if (event.type === 'note' || event.type === 'nevent') return <FeedSkeleton />;
    if (event.type === 'naddr') {
      switch (event.data.kind) {
        case 30023: return <ReaderSkeleton />;
        case 30030: return <EmojiPackSkeleton />;
        case 30311: case 34235: case 34236: return <CenterCard video />;
        case 30000: case 39089: case 39092: return <Rows round />;
        case 34550: return <><Skeleton className="aspect-[3/1]" /><FeedSkeleton /></>;
        case 39000: return <GroupChatSkeleton />;
        case 30402: return <><Skeleton className="aspect-square" /><CenterCard /></>;
        case 31922: case 31923: case 30009: return <CenterCard />;
      }
    }
  } catch { /* Unknown addresses render the not-found page. */ }
  return <CenterCard />;
}

const socialContent: Record<string, ReactNode> = {
  '/social': <><div className="space-y-4 border-b p-4"><div className="flex items-center gap-3">
    <Skeleton className="size-10 rounded-full" /><Skeleton className="h-5 w-2/3" /></div>
    <Skeleton className="ms-auto h-9 w-20 rounded-full" /></div><Skeleton className="mx-4 my-3 h-5 w-36" /><FeedSkeleton /></>, '/social/bookmarks': <FeedSkeleton />, '/social/reads': <ArticleListSkeleton />,
  '/social/reads/write': <div className="space-y-6 p-6"><Skeleton className="h-8 w-3/4" /><Skeleton className="h-11 w-full" /><Skeleton className="h-56 w-full" /></div>,
  '/social/people': <Rows round />, '/social/packs': <PackGridSkeleton />, '/social/communities': <Rows />,
  '/social/groups': <Rows />, '/social/chats': <Rows />, '/social/lists': <Rows />, '/social/badges': <Rows />,
  '/social/rooms': <Rows round />,
  '/social/emojis': <EmojiPackSkeleton />, '/social/live': <StreamCardsSkeleton />,
  '/social/events': <EventsSkeleton />, '/social/market': <MarketSkeleton />, '/social/media': <PhotoSkeleton />,
  '/social/wrapped': <CenterCard />, '/social/insights': <ReportSkeleton />, '/social/subscriptions': <SubscriptionSkeleton />,
};

const tabbedPages = new Set([
  '/social/reads', '/social/explore', '/social/badges', '/social/people',
  '/social/groups', '/social/chats', '/social/lists', '/social/communities', '/social/media',
  '/social/market', '/social/events', '/social/live', '/social/notifications', '/social/emojis',
]);

function SocialFrame({ shell, children }: { shell: boolean; children: ReactNode }) {
  const column = <div className="min-h-dvh min-w-0 w-full max-w-2xl bg-card sm:border-x">{children}</div>;
  if (!shell) return children;
  return <div className="mx-auto flex max-w-7xl justify-center">
    <div className="hidden shrink-0 space-y-6 p-4 md:block md:w-20 xl:w-60">
      {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-8 rounded-full" />)}
    </div>{column}<div className="hidden w-72 shrink-0 space-y-4 p-4 lg:block"><Skeleton className="h-11 rounded-full" /><Rows round /></div>
  </div>;
}

export function PageLoading({ shell = false }: { shell?: boolean }) {
  const { pathname, search } = useLocation();
  const { user } = useCurrentUser();
  const path = pathKey(pathname);
  const params = new URLSearchParams(search);
  let content: ReactNode;
  if (path === '/' || path.startsWith('/chat/')) {
    content = user ? <Messenger chat={path !== '/'} shell={shell} /> : <div className="mx-auto flex max-w-xl flex-col items-center gap-6 px-6 py-10">
      <Skeleton className="size-56 rounded-full" /><Skeleton className="h-12 w-4/5" /><Skeleton className="h-16 w-full" /><Skeleton className="h-12 w-32 rounded-full" />
    </div>;
  } else if (path === '/more' || path === '/social/more') {
    content = <More />;
  } else if (path === '/meeting' || path === '/wallet' || path === '/settings') {
    let panel = <CenterCard />;
    if (path === '/meeting') panel = <Meeting />;
    else if (user) panel = path === '/wallet' ? <Wallet /> : <Settings />;
    content = <><Toolbar /><div className="mx-auto max-w-2xl">{panel}</div></>;
  } else if (path === '/open' || path === '/pay' || /^\/(join|rooms|meeting)\//.test(path)) {
    content = <CenterCard video={path.startsWith('/meeting/')} />;
  } else {
    const social = path.startsWith('/social');
    const detail = path.startsWith('/social/groups/') || path.startsWith('/social/chats/');
    let body = socialContent[path];
    if (detail) body = <GroupChatSkeleton />;
    if (path === '/social/notifications') {
      body = user ? <>
        <div className="flex flex-wrap justify-between gap-2 border-b px-4 py-2 sm:px-6">
          <Skeleton className="h-11 w-32 rounded-full" /><Skeleton className="h-11 w-28 rounded-full" />
        </div>
        {params.get('filter') === 'mentions' ? <FeedSkeleton /> : <NotificationRowsSkeleton />}
      </> : <CenterCard />;
    }
    if (path === '/social/explore') body = ['people', 'topics'].includes(params.get('view') ?? '') ? <Rows round /> : <FeedSkeleton />;
    content = <SocialFrame shell={shell}><Toolbar tabs={tabbedPages.has(path) && (path !== '/social/notifications' || !!user)} />
      {social ? body ?? <CenterCard /> : permalink(path.slice(1), params)}
    </SocialFrame>;
  }
  const messenger = user && (path === '/' || path.startsWith('/chat/'));
  return <div role="status" aria-label={t('Loading')} aria-busy="true" className={cn('w-full',
    messenger ? 'h-full min-h-0' : 'min-h-dvh', messenger && shell && 'app-viewport overflow-hidden')}>
    <div aria-hidden="true" className="pointer-events-none h-full min-h-0">{content}</div>
  </div>;
}
