import { Compass, Copy, MessageSquareText, SlidersHorizontal, Trophy, UserRound, X, Zap } from 'lucide-react';
import { type ReactElement, type ReactNode, Suspense, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { pageScrollSurface, pageScrollTop } from '@/lib/keptPages';
import { ProfileAvatar, ProfileEmojiText } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { QRCodeCanvas } from '@/components/ui/qrcode';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetBody, SheetClose, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { HotPosts, TrendingNow, WhoToFollow } from '@/components/social/WhoToFollow';
import { SupportInvoiceDialog } from '@/components/wallet/SupportInvoiceDialog';
import { useBlockedSet } from '@/hooks/useBlockList';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useContactProfiles } from '@/hooks/useContactProfiles';
import { useHasDiscover } from '@/hooks/useDiscover';
import { useSupporters } from '@/hooks/useSupporters';
import { useToast } from '@/hooks/useToast';
import { profilePath } from '@/lib/profilePath';
import { SUPPORT_ADDRESS, type Supporter } from '@/lib/social/supporters';
import { readWidgets } from '@/lib/social/widgets';
import { displayName } from '@/lib/format';
import { locale, t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { lazy } from '@/lib/lazy';

// Most people keep the usual column: the other parts come when asked for.
const Widget = lazy(() => import('@/components/social/Widgets').then((module) => ({ default: module.Widget })));
const WidgetsDialog = lazy(() => import('@/components/social/Widgets').then((module) => ({ default: module.WidgetsDialog })));

const number = new Intl.NumberFormat(locale());
/** Rows shown at first, and added by each "Show more". */
const PAGE = 10;
const MORE = 20;
/** Gold, silver and bronze for the first three. */
const MEDALS = [
  { badge: 'bg-amber-400 text-amber-950', ring: 'ring-amber-400' },
  { badge: 'bg-slate-300 text-slate-800', ring: 'ring-slate-300' },
  { badge: 'bg-orange-300 text-orange-950', ring: 'ring-orange-300' },
];

type View = 'supporters' | 'discover';
const VIEWS = [
  { id: 'supporters', label: 'Supporters', Icon: Trophy },
  { id: 'discover', label: 'Discover', Icon: Compass },
] as const;

function SupportCard({ walletInactive }: { walletInactive: boolean }) {
  const { toast } = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT_ADDRESS);
      toast({ title: t('Address copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };
  return <section aria-label={t('Support nostr.buzz')} className="relative isolate overflow-hidden rounded-2xl border bg-card p-4 text-card-foreground shadow-sm">
    {/* A soft honey glow behind the card's header. */}
    <div aria-hidden="true" className="pointer-events-none absolute -end-12 -top-16 -z-10 size-44 rounded-full bg-primary/25 blur-3xl" />
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm shadow-primary/30">
        <Zap className="size-5 fill-current" />
      </span>
      <div className="min-w-0">
        <h2 className="font-display text-base leading-tight font-bold">{t('Support nostr.buzz')}</h2>
        <button type="button" onClick={() => void copy()} aria-label={`${t('Copy address')} ${SUPPORT_ADDRESS}`} title={t('Copy address')}
          className="group -ms-1 mt-0.5 flex max-w-full items-center gap-1 rounded-md px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <bdi dir="ltr" className="truncate">{SUPPORT_ADDRESS}</bdi>
          <Copy aria-hidden="true" className="size-3 shrink-0 opacity-70 group-hover:opacity-100" />
        </button>
      </div>
    </div>
    {walletInactive ? <p role="status" className="mt-3 text-xs text-muted-foreground">{t('This wallet cannot accept payments right now.')}</p> : <>
      <Link to={'/wallet?zap=' + encodeURIComponent(SUPPORT_ADDRESS)} aria-label={t('Zap with your nostr.buzz wallet')}
        className="mx-auto mt-4 block aspect-square w-36 max-w-full overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-black/5 transition-transform hover:scale-[1.02] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none">
        <QRCodeCanvas value={SUPPORT_ADDRESS} scale={6} margin={4} className="w-full! [image-rendering:pixelated]" />
      </Link>
      <SupportInvoiceDialog variant="default" className="mt-4 min-h-10 w-full rounded-full font-semibold" />
      <p className="mt-2 text-center text-xs text-muted-foreground">{t('Amounts and comments are public.')}</p>
    </>}
  </section>;
}

/**
 * One place on the board. A supporter's message stays folded behind the message button, so the
 * ranking reads at a glance; it opens as a speech bubble under the name.
 */
function SupporterRow({ rank, entry, name, avatar, href, open, onToggle }: {
  rank: number;
  entry: Supporter;
  name: ReactNode;
  avatar: ReactNode;
  href?: string;
  open: boolean;
  onToggle: () => void;
}) {
  const bubble = useId();
  const medal = MEDALS[rank - 1];
  const identity = <>
    <span className={cn('relative shrink-0 rounded-full', medal && ['ring-2', medal.ring])}>{avatar}</span>
    <span className="min-w-0 flex-1">
      <bdi className="block truncate text-sm font-semibold">{name}</bdi>
      <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
        <Zap aria-hidden="true" className="size-3 shrink-0 fill-amber-400 text-amber-500" />
        {tf('{n} sats', { n: number.format(entry.sats) })}
      </span>
    </span>
  </>;
  return <li className={cn('rounded-xl motion-safe:transition-colors', open ? 'bg-muted/60' : 'hover:bg-accent/70')}>
    <div className="flex min-h-14 items-center gap-2.5 px-1.5 py-1.5">
      <span className={cn('grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-bold tabular-nums', medal ? medal.badge : 'text-muted-foreground')}>
        {number.format(rank)}
      </span>
      {href
        ? <Link to={href} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg no-underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">{identity}</Link>
        : <div className="flex min-w-0 flex-1 items-center gap-2.5">{identity}</div>}
      {entry.message && <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={bubble} aria-label={t('Message')} title={t('Message')}
        className={cn(
          'relative grid size-8 shrink-0 place-items-center rounded-full motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5',
          open ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        )}>
        <MessageSquareText aria-hidden="true" className="size-4" />
      </button>}
    </div>
    {entry.message && <p id={bubble} hidden={!open} dir="auto"
      className="ms-10 me-2 mb-2.5 rounded-2xl rounded-ss-md bg-background px-3 py-2 text-start text-sm whitespace-pre-wrap shadow-sm ring-1 ring-border/60 wrap-anywhere animate-in fade-in-0 slide-in-from-top-1 motion-reduce:animate-none">
      {entry.message}
    </p>}
  </li>;
}

/** The ranking. `opened` is the supporter whose message is open. */
function SupporterRanking({ opened, setOpened }: { opened?: string; setOpened: (key: string | undefined) => void }) {
  const board = useSupporters();
  const entries = board.data?.supporters ?? [];
  const blocked = useBlockedSet();
  const profiles = useContactProfiles(entries.flatMap(({ pubkey }) => pubkey && !blocked.has(pubkey) ? [pubkey] : []));
  const byKey = new Map(profiles.data?.map(person => [person.pubkey, person]));
  const [shown, setShown] = useState(PAGE);
  return <section aria-label={t('Top 100 supporters')}>
      <h2 className="mb-2 flex items-center gap-2 px-1.5 font-display text-base font-bold"><Trophy aria-hidden="true" className="size-4 text-amber-700 dark:text-amber-400" />{t('Top 100 supporters')}</h2>
      {board.isError && <div role="status" className="flex items-center justify-between gap-2 px-1.5 text-sm text-muted-foreground">
        {t('Could not update the ranking.')}<Button size="sm" variant="ghost" onClick={() => void board.refetch()}>{t('Try again')}</Button>
      </div>}
      {board.isPending ? <div role="group" aria-busy="true" aria-label={t('Loading')} className="space-y-1">
        {[1, 2, 3].map(row => <div key={row} className="flex min-h-14 items-center gap-2.5 px-1.5">
          <Skeleton className="size-6 rounded-full" /><Skeleton className="size-9 rounded-full" />
          <div className="flex-1 space-y-1.5"><Skeleton className="h-3.5 w-24" /><Skeleton className="h-3 w-16" /></div>
        </div>)}
      </div> : board.data && !entries.length ? <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
        {t('No supporters yet.')}
      </p> : <>
        <ol className="space-y-0.5">
          {entries.slice(0, shown).map((entry, i) => {
            const { pubkey, sats } = entry;
            const key = pubkey === null ? 'anon:' + entry.id : pubkey;
            if (pubkey && blocked.has(pubkey)) return <li key={key} className="flex min-h-12 items-center gap-2.5 px-1.5 text-xs text-muted-foreground">
              <span className="w-6 text-center tabular-nums">{number.format(i + 1)}</span>
              <span className="flex-1">{t('Blocked')}</span><span className="tabular-nums">{tf('{n} sats', { n: number.format(sats) })}</span>
            </li>;
            const person = pubkey ? byKey.get(pubkey) : undefined;
            return <SupporterRow key={key} rank={i + 1} entry={entry}
              open={opened === key} onToggle={() => setOpened(opened === key ? undefined : key)}
              href={pubkey ? profilePath(pubkey) : undefined}
              name={pubkey ? <ProfileEmojiText text={displayName(pubkey, person?.metadata)} tags={person?.emojiTags} /> : t('Anonymous')}
              avatar={pubkey
                ? <ProfileAvatar pubkey={pubkey} metadata={person?.metadata} emojiTags={person?.emojiTags} className="size-9" />
                : <span className="grid size-9 place-items-center rounded-full bg-muted text-muted-foreground"><UserRound aria-hidden="true" className="size-4" /></span>} />;
          })}
        </ol>
        {entries.length > shown && <Button variant="ghost" size="sm" className="mt-1 w-full rounded-full text-muted-foreground" onClick={() => setShown(shown + MORE)}>
          {t('Show more')}
        </Button>}
      </>}
    </section>;
}

function SupporterBoard({ discover = false }: { discover?: boolean }) {
  const board = useSupporters();
  const [opened, setOpened] = useState<string>();
  // The side column shows the ranking and the suggestions in turn, a minute each.
  const widgets = readWidgets(useChatSettings().settings.sideWidgets);
  const hasDiscover = useHasDiscover();
  const turns = discover && !widgets.length && hasDiscover;
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<View>('supporters');
  const [fading, setFading] = useState(false);
  const fade = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(fade.current), []);
  const view: View = turns ? chosen : 'supporters';
  const show = (next: View) => {
    if (next === chosen || fading) return;
    // The old part fades out, then the new one fades in.
    setFading(true);
    fade.current = setTimeout(() => {
      setChosen(next);
      setFading(false);
    }, 300);
  };
  const tabs = useId();
  return <div className="group/turn space-y-5">
    <SupportCard walletInactive={board.data?.active === false} />
    {turns && <div>
      <div role="tablist" aria-label={t('Supporters')} className="grid grid-cols-2 gap-1 rounded-full bg-muted p-1">
        {VIEWS.map(({ id, label, Icon }) => (
          <button key={id} type="button" role="tab" id={`${tabs}-${id}`} aria-selected={view === id} aria-controls={`${tabs}-panel`} onClick={() => show(id)}
            className={cn('flex min-h-9 min-w-0 items-center justify-center gap-1.5 rounded-full px-2 text-sm font-semibold motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11',
              view === id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
            <Icon aria-hidden="true" className={cn('size-4 shrink-0', view === id && 'text-amber-700 dark:text-amber-400')} />
            <span className="truncate">{t(label)}</span>
          </button>
        ))}
      </div>
      {/* The line fills in a minute, then the other part takes its turn. It waits while the
          pointer is over the column, a key has focus in it, or a message is open. */}
      <div aria-hidden="true" className="mx-4 mt-2 h-0.5 overflow-hidden rounded-full bg-muted motion-reduce:hidden">
        <div key={view} onAnimationEnd={() => show(view === 'supporters' ? 'discover' : 'supporters')} data-paused={opened !== undefined || undefined}
          className="h-full origin-left rounded-full bg-primary/70 motion-safe:animate-[board-turn_60s_linear_both] group-hover/turn:[animation-play-state:paused] group-has-[:focus-visible]/turn:[animation-play-state:paused] data-paused:[animation-play-state:paused] rtl:origin-right" />
      </div>
    </div>}
    {discover && widgets.length > 0 ? widgets.map((id) => id === 'supporters'
      ? <SupporterRanking key={id} opened={opened} setOpened={setOpened} />
      : <Suspense key={id} fallback={<Skeleton className="h-40 w-full rounded-2xl" />}><Widget id={id} /></Suspense>)
    : <div id={turns ? `${tabs}-panel` : undefined} role={turns ? 'tabpanel' : undefined} aria-labelledby={turns ? `${tabs}-${view}` : undefined}
      className={cn('space-y-5 motion-safe:transition-opacity motion-safe:duration-300', fading ? 'opacity-0' : 'opacity-100')}>
    {view === 'discover' ? <><WhoToFollow /><HotPosts /><TrendingNow /></> : <SupporterRanking opened={opened} setOpened={setOpened} />}
    </div>}
    {discover && <>
      <Button type="button" variant="ghost" size="sm" className="w-full rounded-full text-muted-foreground" onClick={() => setChoosing(true)}><SlidersHorizontal aria-hidden="true" /> {t('Customize')}</Button>
      {choosing && <Suspense fallback={null}><WidgetsDialog open onOpenChange={setChoosing} /></Suspense>}
    </>}
  </div>;
}

/** The column beside a page on wide screens, scrolling on its own. */
export function SideColumn({ label, children }: { label: string; children: ReactNode }) {
  // The rail fits in the aside's padding. Changing its content width here can
  // resize the QR and repeatedly switch the ranking between fitting and overflowing.
  return <ScrollArea asChild className="overlay-rail sticky top-[env(safe-area-inset-top)] max-h-[calc(100dvh-env(safe-area-inset-top)-var(--safe-bottom))] w-64 shrink-0 self-start xl:w-80">
    <aside aria-label={label} className="look-panel space-y-5 overscroll-y-contain px-4 py-5 xl:px-5">{children}</aside>
  </ScrollArea>;
}

export function SocialSidebar() {
  return <SideColumn label={t('Supporters')}><SupporterBoard discover /></SideColumn>;
}

/** The supporters board in a sheet. `children` is what opens it; a round trophy button by default. */
export function MobileSupporters({ children }: { children?: ReactElement }) {
  const location = useLocation();
  const navigate = useNavigate();
  const trigger = useRef<HTMLButtonElement>(null);
  const returnPoint = useRef<{ url: string; y: number } | null>(null);
  const open = location.hash === '#supporters';
  const route = { pathname: location.pathname, search: location.search };

  function toggle(next: boolean) {
    if (next === open) return;
    if (next) {
      returnPoint.current = { url: window.location.href, y: pageScrollTop() };
      void navigate({ ...route, hash: '#supporters' }, { state: { ...location.state, openedSupporters: true }, preventScrollReset: true });
    } else if (location.state?.openedSupporters) {
      void navigate(-1);
    } else {
      void navigate({ ...route, hash: '' }, { replace: true, state: location.state, preventScrollReset: true });
    }
  }

  return <Sheet open={open} onOpenChange={toggle}>
    <SheetTrigger asChild ref={trigger}>
      {children ?? <Button variant="ghost" size="icon" aria-label={t('Supporters')} title={t('Supporters')} className="size-11 shrink-0 rounded-full bg-muted hover:bg-accent">
        <Trophy aria-hidden="true" className="size-5 text-amber-700 dark:text-amber-400" />
      </Button>}
    </SheetTrigger>
    <SheetContent side="top" showCloseButton={false} aria-describedby={undefined}
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (!trigger.current?.isConnected) return;
        trigger.current.focus({ preventScroll: true });
        // Some mobile browsers return to the top when Back removes the sheet's fragment.
        const point = returnPoint.current;
        if (point?.url === window.location.href && pageScrollTop() !== point.y) {
          pageScrollSurface().scrollTo({ top: point.y, behavior: 'instant' });
        }
      }}
      className="safe-sides top-[var(--visible-top,0px)] h-[var(--visible-height,100dvh)] w-full gap-0 border-0 pt-[env(safe-area-inset-top)] motion-reduce:animate-none!">
      <div className="flex shrink-0 items-center justify-between border-b px-4 py-1">
        <SheetTitle className="font-display text-xl">{t('Supporters')}</SheetTitle>
        <SheetClose asChild><Button variant="ghost" size="icon" className="size-11" aria-label={t('Close')}><X aria-hidden="true" /></Button></SheetClose>
      </div>
      <SheetBody className="mx-auto w-full max-w-2xl space-y-5 p-4"><SupporterBoard /></SheetBody>
    </SheetContent>
  </Sheet>;
}
