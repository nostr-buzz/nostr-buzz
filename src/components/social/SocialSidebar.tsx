import { ArrowUpRight } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useSyncExternalStore } from 'react';
import { Link, useMatch } from 'react-router-dom';

import { ScrollArea } from '@/components/ui/scroll-area';
import { ProfileAvatar } from '@/components/chat/UserAvatar';
import { PeopleList } from '@/components/social/PeopleList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { displayName, shortNpub } from '@/lib/format';

const wideScreen = '(min-width: 64rem)';
function subscribeWidth(notify: () => void) {
  const media = window.matchMedia(wideScreen);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}

export function SocialSidebar() {
  const wide = useSyncExternalStore(subscribeWidth, () => window.matchMedia(wideScreen).matches, () => false);
  const { user, metadata } = useCurrentUser();
  const peoplePage = useMatch('/social/people');
  if (!wide || (peoplePage && !user)) return null;

  return (
    <ScrollArea asChild className="sticky top-[env(safe-area-inset-top)] max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-72 shrink-0 self-start xl:w-80">
      <aside aria-label="Your network" className="overscroll-y-contain p-4">
        <div className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
          {user && (
            <Link to={`/${nip19.npubEncode(user.pubkey)}`} className="group block focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              <div aria-hidden="true" className="chat-wallpaper h-14 border-b" />
              <div className="px-4 pb-4">
                <div className="-mt-5 flex items-end justify-between">
                  <ProfileAvatar pubkey={user.pubkey} metadata={metadata} className="size-12 ring-4 ring-card" />
                  <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground group-hover:text-foreground">Your profile <ArrowUpRight aria-hidden="true" className="size-3.5" /></span>
                </div>
                <p dir="auto" className="mt-2 truncate text-start font-display text-lg font-bold">{displayName(user.pubkey, metadata)}</p>
                {metadata?.name && <p className="truncate text-sm text-muted-foreground">{metadata.nip05 || shortNpub(user.pubkey)}</p>}
              </div>
            </Link>
          )}
          {!peoplePage && (
            <div className={user ? 'border-t' : undefined}>
              <PeopleList key={user?.pubkey} owner={user?.pubkey} preview />
            </div>
          )}
        </div>
      </aside>
    </ScrollArea>
  );
}
