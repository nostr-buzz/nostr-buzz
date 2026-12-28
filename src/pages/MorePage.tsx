import { useSeoMeta } from '@unhead/react';
import { ChevronRight, type LucideIcon, ScanLine, Settings, Network, Trophy, UserPlus } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';

import { PageHeader } from '@/components/PageHeader';
import { HeaderSearchButton } from '@/components/HeaderSearchButton';
import { LoginArea } from '@/components/auth/LoginArea';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { MobileSupporters } from '@/components/social/SocialSidebar';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { type SocialNavItem, useSocialNav } from '@/hooks/useSocialNav';
import { t } from '@/lib/i18n';
import { sectionDestinations } from '@/lib/sectionNavigation';
import { cn } from '@/lib/utils';

// The scanner brings the camera code with it: loaded when it is first opened.
const QrScannerDialog = lazy(() => import('@/components/chat/QrScannerDialog').then((module) => ({ default: module.QrScannerDialog })));

const InviteDialog = lazy(() => import('@/components/social/InviteDialog'));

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
  tone: string;
}

/** Where each page sits on this page, by its path. */
const CATALOG: Record<string, Entry> = {
  '/social': { group: 'apps', tone: TONE.sky },
  '/social/today': { group: 'discover', tone: TONE.yellow },
  '/social/reads': { group: 'discover', tone: TONE.amber },
  '/social/explore': { group: 'discover', tone: TONE.sky },
  '/social/media': { group: 'discover', tone: TONE.pink },
  '/social/live': { group: 'discover', tone: TONE.red },
  '/social/rooms': { group: 'discover', tone: TONE.orange },
  '/social/events': { group: 'discover', tone: TONE.violet },
  '/social/market': { group: 'discover', tone: TONE.emerald },
  '/social/people': { group: 'people', tone: TONE.blue },
  '/social/packs': { group: 'people', tone: TONE.lime },
  '/social/communities': { group: 'people', tone: TONE.teal },
  '/social/groups': { group: 'people', tone: TONE.indigo },
  '/social/notifications': { group: 'personal', tone: TONE.rose },
  '/social/bookmarks': { group: 'personal', tone: TONE.yellow },
  '/social/lists': { group: 'personal', tone: TONE.slate },
  '/social/badges': { group: 'personal', tone: TONE.amber },
  '/social/insights': { group: 'personal', tone: TONE.sky },
  '/social/emojis': { group: 'personal', tone: TONE.fuchsia },
  '/': { group: 'apps', tone: TONE.green },
  '/meeting': { group: 'apps', tone: TONE.cyan },
  '/wallet': { group: 'apps', tone: TONE.orange },
};

/** One look for every tile, link or button, in the theme's own colours. `border!`: links have no border
 * of their own (index.css), which left only the button tiles outlined. */
const tile = 'relative flex h-full min-h-28 w-full flex-col justify-between gap-4 rounded-3xl border! bg-card p-4 text-start shadow-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring motion-safe:transition-[background-color,scale] motion-safe:active:scale-[0.98]';

/** What a tile shows: its name above its icon. */
function TileFace({ label, icon: Icon, tone, children }: { label: string; icon: LucideIcon; tone: string; children?: ReactNode }) {
  return (
    <>
      <span className="break-words text-lg font-semibold leading-tight">{label}</span>
      <span aria-hidden="true" className={cn('grid size-9 place-items-center rounded-xl', tone)}>
        <Icon className="size-6 stroke-[2.4]" />
      </span>
      {children}
    </>
  );
}

function Count({ item }: { item: SocialNavItem }) {
  if (!item.badge) return null;
  return (
    <span className="inline-block min-w-6 rounded-full bg-primary px-1.5 text-center text-xs leading-6 font-bold text-primary-foreground">
      {item.badge > 99 ? '99+' : item.badge}<span className="sr-only">{t(' new')}</span>
    </span>
  );
}

function Tile({ item, entry }: { item: SocialNavItem; entry: Entry }) {
  return (
    <li className="min-w-0">
      <Link to={item.href ?? item.to} className={tile}>
        <TileFace label={item.label} icon={item.icon} tone={entry.tone}>
          {!!item.badge && <span className="absolute end-4 bottom-4"><Count item={item} /></span>}
        </TileFace>
      </Link>
    </li>
  );
}

const SHORTCUTS = [
  '/wallet', '/meeting', '/social/explore', '/social/media', '/social/events',
  '/social/reads', '/social/people', '/social/notifications', '/social/bookmarks',
  '/social/rooms', '/social/market',
];

export function MorePage() {
  useSeoMeta({ title: t('More · nostr.buzz') });
  const nav = useSocialNav();
  const [scanning, setScanning] = useState(false);
  const { user } = useCurrentUser();
  const [inviting, setInviting] = useState(false);
  const apps = sectionDestinations.flatMap(({ to, label, icon }) => {
    const item = nav.find(link => link.to === to);
    return item ? [{ ...item, label: t(label), icon }] : [];
  });
  const pages = nav.filter(item => item.to !== '/settings' && !apps.some(app => app.to === item.to));
  const placed = [...apps, ...pages]
    .map(item => ({ item, entry: CATALOG[item.to] ?? { group: 'personal', tone: TONE.slate } }));
  const tiles = SHORTCUTS.flatMap(path => placed.filter(({ item }) => item.to === path)).slice(0, user ? 6 : 7);
  const rest = placed.filter(link => !tiles.includes(link));
  return (
    <div className="min-h-full bg-background text-foreground">
      <PageHeader className="safe-sides sticky top-0 z-10 border-b bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex min-h-16 max-w-5xl items-center gap-2 px-4 md:gap-3 md:px-8">
          <AppSwitcher current="more" className="hidden md:flex" />
          <h1 className="min-w-0 flex-1 font-display text-3xl font-bold">{t('More')}</h1>
          <HeaderSearchButton />
          <LoginArea className="shrink-0 [&_button]:h-11" />
          <Link to="/settings" aria-label={t('Settings')} title={t('Settings')} className="grid size-11 shrink-0 place-items-center rounded-full bg-muted hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <Settings aria-hidden="true" className="size-5" />
          </Link>
        </div>
      </PageHeader>
      <main className="mx-auto max-w-5xl px-4 py-4 md:px-8 md:py-6">
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
          <li className="min-w-0">
            <Link to="/buzz-connect" className={tile}><TileFace label={t('Buzz Connect')} icon={Network} tone={TONE.amber} /></Link>
          </li>
          <li className="min-w-0">
            <button type="button" className={tile} onClick={() => setScanning(true)}><TileFace label={t('Scan QR code')} icon={ScanLine} tone={TONE.emerald} /></button>
          </li>
          {user && (
            <li className="min-w-0">
              <button type="button" className={tile} onClick={() => setInviting(true)}><TileFace label={t('Invite friends')} icon={UserPlus} tone={TONE.sky} /></button>
            </li>
          )}
          {tiles.map(({ item, entry }) => <Tile key={item.to} item={item} entry={entry} />)}
          <li className="min-w-0">
            <MobileSupporters>
              <button type="button" className={tile}><TileFace label={t('Supporters')} icon={Trophy} tone={TONE.amber} /></button>
            </MobileSupporters>
          </li>
        </ul>
        <div className="mt-7 grid items-start gap-7 md:grid-cols-2">
          {GROUPS.map(group => {
            const rows = rest.filter(({ entry }) => entry.group === group);
            if (!rows.length) return null;
            return (
              <section key={group} aria-labelledby={`more-${group}`}>
                <h2 id={`more-${group}`} className="mb-2 px-1 text-lg font-semibold">{groupTitle(group)}</h2>
                <ul className="divide-y overflow-hidden rounded-3xl border bg-card">
                  {rows.map(({ item, entry }) => (
                    <li key={item.to}>
                      <Link to={item.href ?? item.to} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                        <span aria-hidden="true" className={cn('grid size-8 shrink-0 place-items-center rounded-lg', entry.tone)}>
                          <item.icon className="size-5" />
                        </span>
                        <span className="flex-1 font-medium">{item.label}</span>
                        <Count item={item} />
                        <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </main>
      {inviting && user && <Suspense fallback={null}><InviteDialog pubkey={user.pubkey} onOpenChange={setInviting} /></Suspense>}
      {scanning && <Suspense fallback={null}><QrScannerDialog open onOpenChange={setScanning} /></Suspense>}
    </div>
  );
}
