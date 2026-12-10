import { useSeoMeta } from '@unhead/react';
import { ChevronRight } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { Link } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { UserAvatar } from '@/components/chat/UserAvatar';
import { SocialHeader } from '@/components/social/SocialLayout';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type SocialNavItem, useSocialNav } from '@/hooks/useSocialNav';
import { displayName } from '@/lib/format';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type Group = 'discover' | 'people' | 'personal' | 'apps';

const GROUPS: Group[] = ['discover', 'people', 'personal', 'apps'];

function groupTitle(group: Group): string {
  switch (group) {
    case 'discover': return t('Discover');
    case 'people': return t('People and groups');
    case 'personal': return t('Personal');
    case 'apps': return t('Apps');
  }
}

/** Icon colors: a light wash of the color behind a darker icon, at least 3:1 in both themes. */
const TONE = {
  amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  sky: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  pink: 'bg-pink-500/15 text-pink-700 dark:text-pink-300',
  red: 'bg-red-500/15 text-red-700 dark:text-red-300',
  violet: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  emerald: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  blue: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  lime: 'bg-lime-500/15 text-lime-700 dark:text-lime-300',
  teal: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
  indigo: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
  green: 'bg-green-500/15 text-green-700 dark:text-green-300',
  cyan: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
  orange: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
  rose: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  yellow: 'bg-yellow-500/15 text-yellow-700 dark:text-yellow-300',
  fuchsia: 'bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300',
  slate: 'bg-slate-500/15 text-slate-700 dark:text-slate-300',
};

interface Entry {
  group: Group;
  /** What the page is for, in a few words. */
  hint: string;
  tone: string;
}

/** Where each page sits on this page, by its path. */
function catalog(): Record<string, Entry> {
  return {
    '/social/reads': { group: 'discover', hint: t('Articles'), tone: TONE.amber },
    '/social/explore': { group: 'discover', hint: t('Trending'), tone: TONE.sky },
    '/social/media': { group: 'discover', hint: t('Photos and videos'), tone: TONE.pink },
    '/social/live': { group: 'discover', hint: t('Live streams'), tone: TONE.red },
    '/social/rooms': { group: 'discover', hint: t('Listen and talk live'), tone: TONE.orange },
    '/social/events': { group: 'discover', hint: t('Meetups'), tone: TONE.violet },
    '/social/market': { group: 'discover', hint: t('Buy and sell'), tone: TONE.emerald },
    '/social/people': { group: 'people', hint: t('Find people'), tone: TONE.blue },
    '/social/packs': { group: 'people', hint: t('Follow many at once'), tone: TONE.lime },
    '/social/communities': { group: 'people', hint: t('Topic boards'), tone: TONE.teal },
    '/social/groups': { group: 'people', hint: t('Group chats'), tone: TONE.indigo },
    '/social/notifications': { group: 'personal', hint: t('Replies and zaps'), tone: TONE.rose },
    '/social/bookmarks': { group: 'personal', hint: t('Saved posts'), tone: TONE.yellow },
    '/social/lists': { group: 'personal', hint: t('People lists'), tone: TONE.slate },
    '/social/badges': { group: 'personal', hint: t('Your badges'), tone: TONE.amber },
    '/social/insights': { group: 'personal', hint: t('How your posts do'), tone: TONE.sky },
    '/social/emojis': { group: 'personal', hint: t('Custom emoji'), tone: TONE.fuchsia },
    '/': { group: 'apps', hint: t('Private chats'), tone: TONE.green },
    '/meeting': { group: 'apps', hint: t('Video calls'), tone: TONE.cyan },
    '/wallet': { group: 'apps', hint: t('Sats and ecash'), tone: TONE.orange },
  };
}

const card = 'rounded-2xl border bg-background/60 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring motion-safe:transition-[background-color,scale] motion-safe:active:scale-[0.98]';

function Tile({ item, entry, alone }: { item: SocialNavItem; entry: Entry; alone: boolean }) {
  return (
    // On phones the grid has two columns: a last tile left alone takes the whole row, laid out as one.
    <li className={cn(alone && 'max-sm:col-span-2')}>
      <Link to={item.href ?? item.to} className={cn(card, 'relative flex h-full min-h-28 flex-col gap-3 p-4', alone && 'max-sm:min-h-0 max-sm:flex-row max-sm:items-center max-sm:gap-4')}>
        <span aria-hidden="true" className={cn('flex size-10 items-center justify-center rounded-xl', entry.tone)}>
          <item.icon className="size-5" />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-semibold leading-tight">{item.label}</span>
          {entry.hint && <span className="mt-1 line-clamp-2 block text-sm leading-snug text-muted-foreground">{entry.hint}</span>}
        </span>
        {!!item.badge && (
          <span className="absolute end-3 top-3 min-w-6 rounded-full bg-primary px-1.5 text-center text-xs leading-6 font-bold text-primary-foreground">
            {item.badge > 99 ? '99+' : item.badge}<span className="sr-only">{t(' new')}</span>
          </span>
        )}
      </Link>
    </li>
  );
}

function AccountCard() {
  const { user, metadata } = useCurrentUser();
  if (!user) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed p-6 text-center">
        <p className="text-muted-foreground">{t('Join to post, chat and zap.')}</p>
        <LoginArea className="max-w-60" />
      </div>
    );
  }
  return (
    <Link to={`/${nip19.npubEncode(user.pubkey)}`} className={cn(card, 'flex items-center gap-4 p-4')}>
      <UserAvatar pubkey={user.pubkey} className="size-14 text-xl" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-display text-lg font-bold" dir="auto">{displayName(user.pubkey, metadata)}</span>
        <span className="block text-sm text-muted-foreground">{t('View profile')}</span>
      </span>
      <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground rtl:-scale-x-100" />
    </Link>
  );
}

/** Everything in the app on one page, reached from More on the phone bar. */
export function MorePage() {
  const { user } = useCurrentUser();
  const items = useSocialNav();
  useSeoMeta({ title: t('More · nostr.buzz') });

  const profilePath = user ? `/${nip19.npubEncode(user.pubkey)}` : undefined;
  const settings = items.find((item) => item.to === '/settings');
  const entries = catalog();
  // A page added to the bar's list later still shows here, under Personal, until it gets a place.
  const placed = items
    .filter((item) => item.to !== '/settings' && item.to !== profilePath && (entries[item.to] || item.inMore))
    .map((item) => ({ item, entry: entries[item.to] ?? { group: 'personal' as const, hint: '', tone: TONE.slate } }));

  return (
    <>
      <SocialHeader>
        <div className="flex h-14 items-center px-4 sm:px-6">
          <h1 className="font-display text-xl font-bold">{t('More')}</h1>
        </div>
      </SocialHeader>
      <div className="flex flex-col gap-6 px-4 py-4 sm:px-6">
        <AccountCard />
        {GROUPS.map((group) => {
          const tiles = placed.filter(({ entry }) => entry.group === group);
          if (!tiles.length) return null;
          return (
            <section key={group} aria-labelledby={`more-${group}`} className="flex flex-col gap-3">
              <h2 id={`more-${group}`} className="px-1 text-sm font-semibold text-muted-foreground">{groupTitle(group)}</h2>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {tiles.map(({ item, entry }, index) => (
                  <Tile key={item.to} item={item} entry={entry} alone={index === tiles.length - 1 && index % 2 === 0} />
                ))}
              </ul>
            </section>
          );
        })}
        {settings && (
          <Link to={settings.href ?? settings.to} className={cn(card, 'flex min-h-14 items-center gap-4 px-4 py-3')}>
            <span aria-hidden="true" className={cn('flex size-10 items-center justify-center rounded-xl', TONE.slate)}>
              <settings.icon className="size-5" />
            </span>
            <span className="flex-1 font-semibold">{settings.label}</span>
            <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground rtl:-scale-x-100" />
          </Link>
        )}
      </div>
    </>
  );
}
