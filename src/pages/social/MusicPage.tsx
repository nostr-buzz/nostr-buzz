import { useSeoMeta } from '@unhead/react';
import { ArrowUpDown, Check, Ellipsis, Heart, ListPlus, Loader2, Music, Pencil, Play, Plus, Search, Shuffle, Smartphone, Trash2, Upload } from 'lucide-react';
import { type DragEvent, type FormEvent, type ReactNode, type RefObject, useDeferredValue, useId, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { HeaderAction } from '@/components/HeaderAction';
import { HeaderBack } from '@/components/HeaderBack';
import { AuthorName } from '@/components/chat/UserAvatar';
import { Cover } from '@/components/media/Cover';
import { SortableSongs } from '@/components/media/SortableSongs';
import { Artwork, Equalizer, PlayIcon, TrackBy, TrackList } from '@/components/media/TrackPlayer';
import { FeedEmpty } from '@/components/social/FeedList';
import { FollowsOnlyToggle } from '@/components/social/FollowsOnlyToggle';
import { LibraryDialog } from '@/components/social/library/LibraryDialog';
import { SocialHeader } from '@/components/social/SocialLayout';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { PageTabsList, PageTabsTrigger, Tabs } from '@/components/ui/tabs';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLibrary } from '@/hooks/useLibrary';
import { useToast } from '@/hooks/useToast';
import { useTrack } from '@/hooks/useTrack';
import { t, tf } from '@/lib/i18n';
import { addSongs, createPlaylist, deletePlaylist, type MyPlaylist, openMyMusic, orderPlaylist, renamePlaylist, useMyMusic } from '@/lib/media/myMusic';
import { playShuffled, playTrack, togglePlay, type Track } from '@/lib/media/player';
import { sanitizeUrl } from '@/lib/sanitize';
import { itemRoute, librarySections, tagOf } from '@/lib/social/library';
import { trackForm } from '@/lib/social/libraryForms';
import { isAlbum, playlistAddresses, trackOf } from '@/lib/social/music';
import { cn } from '@/lib/utils';

const HOME = '/social/music';
const PAGE = 60;
const ACCEPT = 'audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.flac,.wav,.weba';
const menuItems = '[&_[role=menuitem]]:min-h-9 pointer-coarse:[&_[role=menuitem]]:min-h-11';
const pill = 'rounded-full pointer-coarse:h-11';

const useMine = () => useMyMusic(useCurrentUser().user?.pubkey);
const says = (track: Track, words: string) => `${track.title} ${track.artist ?? ''}`.toLowerCase().includes(words);

/** "24 songs · 1 h 32 min" */
function summary(tracks: readonly Track[]): string {
  const minutes = Math.round(tracks.reduce((sum, { duration }) => sum + (duration ?? 0), 0) / 60);
  const count = tracks.length === 1 ? t('1 song') : tf('{n} songs', { n: tracks.length });
  if (!minutes) return count;
  return `${count} · ${minutes < 60 ? tf('{n} min', { n: minutes }) : tf('{h} h {m} min', { h: Math.floor(minutes / 60), m: minutes % 60 })}`;
}

/* ---------- adding songs from files ---------- */

function useAddSongs() {
  const picker = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [over, setOver] = useState(false);
  const { toast } = useToast();
  const add = async (files: readonly File[]) => {
    if (!files.length || progress) return;
    setProgress({ done: 0, total: files.length });
    try {
      const { added, known, failed } = await addSongs(files, (done, total) => setProgress({ done, total }));
      toast({
        title: added.length === 1 ? tf('Added {name}', { name: added[0].title }) : added.length ? tf('{n} songs added', { n: added.length }) : t('No new songs'),
        description: [known && tf('{n} were here already.', { n: known }), failed && tf("{n} can't be played here.", { n: failed })].filter(Boolean).join(' ') || undefined,
        ...(failed && !added.length && { variant: 'destructive' as const }),
      });
    } catch (error) {
      toast({ title: t('Could not add the songs'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setProgress(undefined);
    }
  };
  const holdsFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');
  return {
    picker, progress, add, over, pick: () => picker.current?.click(),
    drop: {
      onDragOver: (event: DragEvent) => { if (holdsFiles(event)) { event.preventDefault(); setOver(true); } },
      onDragLeave: (event: DragEvent) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(false); },
      onDrop: (event: DragEvent) => {
        if (!holdsFiles(event)) return;
        event.preventDefault();
        setOver(false);
        void add([...event.dataTransfer.files]);
      },
    },
  };
}
type Adding = ReturnType<typeof useAddSongs>;

/** Takes songs dropped anywhere on the page, and shows how far they are. */
function DropZone({ adding, children }: { adding: Adding; children: ReactNode }) {
  const { picker, progress, add, over, drop } = adding;
  return (
    <div {...drop} className="relative min-h-[60dvh] flex-1">
      <input ref={picker as RefObject<HTMLInputElement>} type="file" accept={ACCEPT} multiple hidden aria-label={t('Add songs')}
        onChange={(event) => { void add([...event.target.files ?? []]); event.target.value = ''; }} />
      {progress && (
        <div role="status" className="m-4 rounded-2xl border bg-card p-4 sm:mx-6">
          <p className="mb-2 font-medium">{tf('Adding {n} of {total}', { n: Math.min(progress.done + 1, progress.total), total: progress.total })}</p>
          <Progress value={(progress.done / progress.total) * 100} aria-label={t('Adding songs')} />
        </div>
      )}
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-3xl border-2 border-dashed border-primary bg-background/90">
          <p className="flex items-center gap-3 font-display text-2xl font-bold"><Music aria-hidden="true" className="size-8" /> {t('Drop your songs here')}</p>
        </div>
      )}
    </div>
  );
}

/* ---------- playlists ---------- */

function NameDialog({ list, onClose, onSaved }: { list?: MyPlaylist; onClose: () => void; onSaved?: (list: MyPlaylist) => void }) {
  const [name, setName] = useState(list?.name ?? '');
  const id = useId();
  const { toast } = useToast();
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    void (list ? renamePlaylist(list.id, name) : createPlaylist(name).then((made) => onSaved?.(made))).then(onClose,
      (error: Error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }));
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{list ? t('Rename playlist') : t('New playlist')}</DialogTitle><DialogDescription>{t('Only you see it, on this device.')}</DialogDescription></DialogHeader>
        <DialogBody><form id={id} onSubmit={save}><Input autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={100} dir="auto" aria-label={t('Name')} placeholder={t('Name')} /></form></DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" form={id} disabled={!name.trim()}>{list ? t('Save') : t('Create')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteList({ list, onClose, onDeleted }: { list: MyPlaylist; onClose: () => void; onDeleted: () => void }) {
  const { toast } = useToast();
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>{t('Delete this playlist?')}</AlertDialogTitle><AlertDialogDescription>{t('Its songs stay in your music.')}</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => void deletePlaylist(list.id).then(onDeleted, (error: Error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }))}>{t('Delete')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* ---------- pieces of the first page ---------- */

const IconCover = ({ icon: Icon, className, tone }: { icon: typeof Heart; className?: string; tone: string }) => (
  <span aria-hidden="true" className={cn('relative grid shrink-0 place-items-center overflow-hidden text-white', tone, className)}>
    <span className="absolute inset-0 [background-image:var(--comb-pattern)] bg-size-[28px_50px] opacity-40" />
    <Icon className="relative size-2/5 fill-current" />
  </span>
);
const LIKED = 'bg-rose-600';
const DEVICE = 'bg-amber-700';

/** A wide tile that opens a list, with a button that plays it at once. */
function Tile({ to, name, tracks, cover }: { to: string; name: string; tracks: readonly Track[]; cover: ReactNode }) {
  return (
    <li className="group relative flex h-18 items-center gap-3 overflow-hidden rounded-2xl border bg-card pe-3 hover:bg-accent/50 motion-safe:transition-colors">
      {cover}
      <Link to={to} className="min-w-0 flex-1 after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring">
        <span dir="auto" className="block truncate font-semibold">{name}</span>
        <span className="block truncate text-sm text-muted-foreground">{tracks.length === 1 ? t('1 song') : tf('{n} songs', { n: tracks.length })}</span>
      </Link>
      {tracks.length > 0 && (
        <Button type="button" size="icon" className="relative z-10 size-10 rounded-full opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100" aria-label={tf('Play {title}', { title: name })} onClick={() => playTrack(tracks[0], tracks)}>
          <Play className="ms-0.5 fill-current" />
        </Button>
      )}
    </li>
  );
}

function Shelf({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="pt-8">
      <div className="flex min-h-9 items-center justify-between gap-3 px-4 sm:px-6"><h2 className="font-display text-xl font-bold">{title}</h2>{action}</div>
      <ScrollArea axis="x"><ul className="flex gap-4 px-4 pt-3 pb-4 sm:px-6">{children}</ul></ScrollArea>
    </section>
  );
}

function SongCard({ track, queue }: { track: Track; queue: readonly Track[] }) {
  const { here, playing, waiting, failed } = useTrack(track.key);
  const active = playing || waiting;
  return (
    <li className="w-36 shrink-0 sm:w-40">
      <button type="button" onClick={() => here ? togglePlay() : playTrack(track, queue)} aria-label={tf(active ? 'Pause {title}' : 'Play {title}', { title: track.title })}
        className="group block w-full rounded-2xl text-start focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
        <span className="relative block">
          <Artwork src={track.image} seed={track.key} large className="aspect-square w-full rounded-2xl" />
          <span className={cn('absolute end-2 bottom-2 grid size-11 place-items-center rounded-full bg-primary text-primary-foreground shadow-md motion-safe:transition-[opacity,translate]', !here && 'opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 motion-safe:translate-y-1 motion-safe:group-hover:translate-y-0')}>
            {here && playing && !waiting ? <Equalizer playing /> : <PlayIcon playing={false} waiting={waiting} failed={failed} />}
          </span>
        </span>
        <span dir="auto" className="mt-2 block truncate font-semibold">{track.title}</span>
        <TrackBy track={track} className="block truncate text-sm text-muted-foreground" />
      </button>
    </li>
  );
}

type NostrList = NonNullable<ReturnType<typeof useLibrary>['items']>[number];
function AlbumCard({ event, className }: { event: NostrList; className?: string }) {
  return (
    <li className={className}>
      <Link to={itemRoute(event)} className="group block rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
        <span className="block overflow-hidden rounded-2xl"><Artwork src={sanitizeUrl(tagOf(event, 'image'))} seed={event.id} large className="aspect-square w-full rounded-2xl motion-safe:transition-transform motion-safe:group-hover:scale-105" /></span>
        <span dir="auto" className="mt-2 block truncate font-semibold">{tagOf(event, 'title')}</span>
        <span className="block truncate text-sm text-muted-foreground">{isAlbum(event) ? t('Album') : t('Playlist')} · <AuthorName pubkey={event.pubkey} /></span>
      </Link>
    </li>
  );
}

const Waiting = () => Array.from({ length: 6 }, (_, index) => <li key={index} className="w-36 shrink-0 sm:w-40"><Skeleton className="aspect-square w-full rounded-2xl" /><Skeleton className="mt-2 h-4 w-3/4" /></li>);

/** What the page says before there is any music in it. */
function Welcome({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="mx-4 mt-6 flex flex-col items-center rounded-3xl border bg-card px-6 py-12 text-center sm:mx-6">
      <span aria-hidden="true" className="relative mb-8 block h-32 w-56">
        <Artwork src={undefined} seed="bee" className="absolute start-0 top-4 size-24 -rotate-12 rounded-2xl opacity-80 rtl:rotate-12" />
        <Artwork src={undefined} seed="hive" className="absolute end-0 top-4 size-24 rotate-12 rounded-2xl opacity-80 rtl:-rotate-12" />
        <span className="absolute start-1/2 top-0 grid size-32 -translate-x-1/2 place-items-center rounded-3xl bg-primary text-primary-foreground shadow-lg rtl:translate-x-1/2"><Equalizer playing className="scale-[2.6]" /></span>
      </span>
      <h2 className="font-display text-3xl font-bold">{t('Bring your music')}</h2>
      <p className="mt-2 max-w-sm text-lg text-muted-foreground">{t('Your songs stay on this device. Only you hear them.')}</p>
      <Button type="button" size="lg" className="mt-6 h-12 rounded-full px-6 text-base" onClick={onAdd}><Plus /> {t('Add songs')}</Button>
    </div>
  );
}

/* ---------- the first page ---------- */

const TABS = ['yours', 'songs', 'lists'] as const;
type Tab = typeof TABS[number];

export function MusicPage() {
  const { list } = useParams<{ list: string }>();
  return list ? <ListPage key={list} id={list} /> : <MusicHome />;
}

function MusicHome() {
  useSeoMeta({ title: t('Music · nostr.buzz') });
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find((name) => name === params.get('tab')) ?? 'yours';
  const search = params.get('q') ?? '';
  const slow = useDeferredValue(search).trim().toLowerCase();
  const adding = useAddSongs();
  const [dialog, setDialog] = useState<'list' | 'share'>();
  const [followsOnly, setFollowsOnly] = useState(false);
  const change = (part: { tab?: string; q?: string }) => {
    const now = { tab, q: search, ...part };
    setParams({ ...(now.tab !== 'yours' && { tab: now.tab }), ...(now.q && { q: now.q }) }, { replace: true });
  };
  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <h1 className="min-w-0 truncate font-display text-xl font-bold">{t('Music')}</h1>
          <div className="flex items-center gap-2">
            {tab !== 'yours' && user && <FollowsOnlyToggle pressed={followsOnly} onPressedChange={setFollowsOnly} />}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><HeaderAction icon={Plus} label={t('Add')} /></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className={cn('min-w-56', menuItems)}>
                <DropdownMenuItem disabled={!!adding.progress} onSelect={adding.pick}><Smartphone /> {t('Songs from this device')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog('list')}><ListPlus /> {t('New playlist')}</DropdownMenuItem>
                {user && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => setDialog('share')}><Upload /> {t('Share a song')}</DropdownMenuItem></>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <div className="px-4 pb-3 sm:px-6">
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={search} onChange={(event) => change({ q: event.target.value })} placeholder={t('Songs and artists')} aria-label={t('Songs and artists')} className="rounded-full ps-9" dir="auto" />
          </div>
        </div>
        <Tabs value={tab} onValueChange={(value) => change({ tab: value })} className="gap-0">
          <PageTabsList aria-label={t('Music')} className="px-4 sm:px-6">
            <PageTabsTrigger value="yours">{t('Yours')}</PageTabsTrigger>
            <PageTabsTrigger value="songs">{t('Discover')}</PageTabsTrigger>
            <PageTabsTrigger value="lists">{t('Albums')}</PageTabsTrigger>
          </PageTabsList>
        </Tabs>
      </SocialHeader>
      <DropZone adding={adding}>
        {tab === 'yours' ? <Yours words={slow} adding={adding} onSeeAll={(name) => change({ tab: name, q: '' })} onNewList={() => setDialog('list')} /> : <Everyone key={tab} tab={tab} words={slow} followsOnly={followsOnly} />}
      </DropZone>
      {dialog === 'list' && <NameDialog onClose={() => setDialog(undefined)} onSaved={(list) => navigate(`${HOME}/${list.id}`)} />}
      {dialog === 'share' && <LibraryDialog form={trackForm()} onClose={() => setDialog(undefined)} onSaved={(event) => navigate(itemRoute(event))} />}
    </>
  );
}

const sectionOf = (id: 'music' | 'playlists') => librarySections().find((section) => section.id === id)!;

function Yours({ words, adding, onSeeAll, onNewList }: { words: string; adding: Adding; onSeeAll: (tab: Tab) => void; onNewList: () => void }) {
  const music = useMine();
  const me = useCurrentUser().user?.pubkey;
  const [songSection] = useState(() => sectionOf('music'));
  const [listSection] = useState(() => sectionOf('playlists'));
  const songs = useLibrary(songSection, false, '');
  const lists = useLibrary(listSection, false, '');
  const newest = useMemo(() => songs.items?.slice(0, 20).flatMap((event) => trackOf(event) ?? []), [songs.items]);
  const found = useMemo(() => {
    if (!words) return [];
    const all = [...music.songs, ...music.liked, ...music.playlists.flatMap(({ tracks }) => tracks), ...(songs.items ?? []).flatMap((event) => trackOf(event) ?? [])];
    return [...new Map(all.map((track) => [track.key, track])).values()].filter((track) => says(track, words)).slice(0, 100);
  }, [words, music, songs.items]);

  if (words) return found.length ? <div className="px-2 py-3 sm:px-4"><TrackList tracks={found} label={t('Songs')} numbered={false} /></div> : <FeedEmpty>{t('No matches.')}</FeedEmpty>;
  const mine = lists.items?.filter((event) => event.pubkey === me && playlistAddresses(event).length) ?? [];
  const empty = music.ready && !music.songs.length && !music.liked.length && !music.playlists.length;
  const all = (tab: Tab) => <Button type="button" variant="ghost" size="sm" className={pill} onClick={() => onSeeAll(tab)}>{t('See all')}</Button>;
  return (
    <div className="pb-8">
      {music.failed ? <FeedEmpty>{t("Your music can't be opened in this browser.")}</FeedEmpty>
        : empty ? <Welcome onAdd={adding.pick} />
          : (
            <ul aria-label={t('Your music')} className="grid gap-3 px-4 pt-5 sm:grid-cols-2 sm:px-6">
              <Tile to={`${HOME}/liked`} name={t('Liked songs')} tracks={music.liked} cover={<IconCover icon={Heart} tone={LIKED} className="h-full w-18" />} />
              <Tile to={`${HOME}/device`} name={t('On this device')} tracks={music.songs} cover={<IconCover icon={Music} tone={DEVICE} className="h-full w-18" />} />
              {music.playlists.map((list) => <Tile key={list.id} to={`${HOME}/${list.id}`} name={list.name} tracks={list.tracks} cover={<Cover tracks={list.tracks} seed={list.id} className="size-18 rounded-none" />} />)}
              <li>
                <button type="button" onClick={onNewList} className="flex h-18 w-full items-center gap-3 rounded-2xl border border-dashed text-start font-semibold text-muted-foreground hover:bg-accent/50 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <span className="grid w-18 place-items-center"><Plus aria-hidden="true" className="size-6" /></span>{t('New playlist')}
                </button>
              </li>
            </ul>
          )}
      {music.recent.length > 0 && <Shelf title={t('Recently played')}>{music.recent.slice(0, 15).map((track) => <SongCard key={track.key} track={track} queue={music.recent} />)}</Shelf>}
      {mine.length > 0 && <Shelf title={t('Your public lists')}>{mine.map((event) => <AlbumCard key={event.id} event={event} className="w-36 shrink-0 sm:w-40" />)}</Shelf>}
      {(!newest || newest.length > 0) && <Shelf title={t('New songs')} action={all('songs')}>{newest ? newest.map((track) => <SongCard key={track.key} track={track} queue={newest} />) : <Waiting />}</Shelf>}
      {(!lists.items || lists.items.length > 0) && <Shelf title={t('Albums and playlists')} action={all('lists')}>{lists.items ? lists.items.slice(0, 15).map((event) => <AlbumCard key={event.id} event={event} className="w-36 shrink-0 sm:w-40" />) : <Waiting />}</Shelf>}
    </div>
  );
}

/** Music everyone shares on Nostr. */
function Everyone({ tab, words, followsOnly }: { tab: 'songs' | 'lists'; words: string; followsOnly: boolean }) {
  const [section] = useState(() => sectionOf(tab === 'songs' ? 'music' : 'playlists'));
  const [count, setCount] = useState(PAGE);
  const { items, isError } = useLibrary(section, followsOnly, words);
  const tracks = useMemo(() => tab === 'songs' ? items?.flatMap((event) => trackOf(event) ?? []) ?? [] : [], [tab, items]);
  if (!items) return isError ? <FeedEmpty>{t("Couldn't load. Try again.")}</FeedEmpty> : <div className="space-y-2 p-4 sm:px-6">{Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-14 w-full rounded-xl" />)}</div>;
  if (!items.length) return <FeedEmpty>{words ? t('No matches.') : followsOnly ? t('Nothing from people you follow yet.') : t('Nothing here yet.')}</FeedEmpty>;
  return (
    <div className="pb-8">
      {tab === 'songs' ? (
        <>
          <PlayBar tracks={tracks} />
          <div className="px-2 sm:px-4"><TrackList tracks={tracks} shown={count} label={t('Songs')} /></div>
        </>
      ) : <ul className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 sm:px-6">{items.slice(0, count).map((event) => <AlbumCard key={event.id} event={event} />)}</ul>}
      {items.length > count && <div className="flex justify-center p-6"><Button variant="outline" className={pill} onClick={() => setCount(count + PAGE)}>{t('Show more')}</Button></div>}
    </div>
  );
}

function PlayBar({ tracks, children }: { tracks: readonly Track[]; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-4 sm:px-6">
      <Button type="button" className="h-11 rounded-full px-5" disabled={!tracks.length} onClick={() => playTrack(tracks[0], tracks)}><Play className="fill-current" /> {t('Play')}</Button>
      <Button type="button" variant="secondary" className="h-11 rounded-full px-5" disabled={tracks.length < 2} onClick={() => playShuffled(tracks)}><Shuffle /> {t('Shuffle')}</Button>
      {children}
    </div>
  );
}

/* ---------- one list ---------- */

type Order = 'newest' | 'title' | 'artist';
const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
const SORT: Record<Exclude<Order, 'newest'>, (a: Track, b: Track) => number> = {
  title: (a, b) => compare(a.title, b.title),
  artist: (a, b) => compare(a.artist ?? '', b.artist ?? '') || compare(a.title, b.title),
};

function ListPage({ id }: { id: string }) {
  const music = useMine();
  const pubkey = useCurrentUser().user?.pubkey;
  const navigate = useNavigate();
  const adding = useAddSongs();
  const { toast } = useToast();
  const [order, setOrder] = useState<Order>('newest');
  const [count, setCount] = useState(PAGE);
  const [arranging, setArranging] = useState(false);
  const [dialog, setDialog] = useState<'rename' | 'delete'>();
  const device = id === 'device';
  const liked = id === 'liked';
  const list = device || liked ? undefined : music.playlists.find((item) => item.id === id);
  const name = device ? t('On this device') : liked ? t('Liked songs') : list?.name ?? t('Playlist');
  useSeoMeta({ title: tf('{title} · Music', { title: name }) });
  const own = device ? music.songs : liked ? music.liked : list?.tracks;
  const tracks = useMemo(() => !own ? [] : order === 'newest' ? own : [...own].sort(SORT[order]), [own, order]);

  if (music.failed) return <><Bar name={name} /><FeedEmpty><p>{t("Your music can't be opened in this browser.")}</p><Button variant="outline" className={cn('mt-4', pill)} onClick={() => void openMyMusic(pubkey)}>{t('Try again')}</Button></FeedEmpty></>;
  if (!music.ready) return <><Bar name={name} /><div className="flex gap-5 p-4 sm:p-6"><Skeleton className="size-32 rounded-3xl sm:size-44" /><div className="flex-1 space-y-3 pt-6"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-4 w-1/3" /></div></div></>;
  if (!own) return <Navigate replace to={HOME} />;

  const failed = (error: Error) => void toast({ title: t('Could not save'), description: error.message, variant: 'destructive' });
  const reorder = (next: Track[]) => { if (list) void orderPlaylist(list.id, next).catch(failed); };
  const takeOut = (track: Track) => reorder(own.filter(({ key }) => key !== track.key));
  const big = 'size-32 shrink-0 rounded-3xl shadow-lg sm:size-44';
  const sorts: [Order, string][] = [['newest', t('Newest first')], ['title', t('By title')], ['artist', t('By artist')]];
  return (
    <>
      <Bar name={name}>{device && <HeaderAction icon={Plus} label={t('Add songs')} disabled={!!adding.progress} onClick={adding.pick} />}</Bar>
      <DropZone adding={adding}>
        <div className="flex items-end gap-5 px-4 pt-6 sm:px-6">
          {device ? <IconCover icon={Music} tone={DEVICE} className={big} /> : liked ? <IconCover icon={Heart} tone={LIKED} className={big} /> : <Cover tracks={own} seed={id} large className={big} />}
          <div className="min-w-0 pb-1">
            <h2 dir="auto" className="line-clamp-3 font-display text-3xl font-bold break-words sm:text-4xl">{name}</h2>
            <p className="mt-1 text-muted-foreground">{summary(own)}</p>
          </div>
        </div>
        <PlayBar tracks={tracks}>
          {!list && own.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-11 rounded-full" aria-label={t('Sort')} title={t('Sort')}><ArrowUpDown /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="start" className={cn('min-w-44', menuItems)}>
                {sorts.map(([value, label]) => <DropdownMenuItem key={value} onSelect={() => setOrder(value)}><Check className={cn(order !== value && 'invisible')} /> {label}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {list && own.length > 1 && <Button type="button" variant={arranging ? 'default' : 'ghost'} className="h-11 rounded-full px-4" aria-pressed={arranging} onClick={() => setArranging(!arranging)}>{arranging ? <><Check /> {t('Done')}</> : <><ArrowUpDown /> {t('Arrange')}</>}</Button>}
          {list && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-11 rounded-full" aria-label={tf('More for {title}', { title: name })}><Ellipsis /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className={cn('min-w-44', menuItems)}>
                <DropdownMenuItem onSelect={() => setDialog('rename')}><Pencil /> {t('Rename')}</DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog('delete')}><Trash2 /> {t('Delete')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </PlayBar>
        {!own.length ? (
          <FeedEmpty>
            <p>{device ? t('No songs here yet.') : liked ? t('Tap the heart on a song to keep it here.') : t("Add songs from any song's menu.")}</p>
            {device ? <Button className={cn('mt-4', pill)} disabled={!!adding.progress} onClick={adding.pick}>{adding.progress ? <Loader2 className="motion-safe:animate-spin" /> : <Plus />} {t('Add songs')}</Button>
              : <Button asChild variant="outline" className={cn('mt-4', pill)}><Link to={liked ? `${HOME}?tab=songs` : `${HOME}/device`}>{t('Find songs')}</Link></Button>}
          </FeedEmpty>
        ) : (
          <div className="px-2 pb-8 sm:px-4">
            {arranging && list ? (
              <SortableSongs tracks={own} label={t('Songs')} onRemove={(at) => reorder(own.filter((_, index) => index !== at))}
                onMove={(from, to) => { const next = [...own]; next.splice(to, 0, ...next.splice(from, 1)); reorder(next); }} />
            ) : <TrackList tracks={tracks} shown={count} label={t('Songs')} onRemove={list ? takeOut : undefined} />}
            {!arranging && tracks.length > count && <div className="flex justify-center p-6"><Button variant="outline" className={pill} onClick={() => setCount(count + PAGE)}>{t('Show more')}</Button></div>}
          </div>
        )}
      </DropZone>
      {dialog === 'rename' && list && <NameDialog list={list} onClose={() => setDialog(undefined)} />}
      {dialog === 'delete' && list && <DeleteList list={list} onClose={() => setDialog(undefined)} onDeleted={() => navigate(HOME, { replace: true })} />}
    </>
  );
}

function Bar({ name, children }: { name: string; children?: ReactNode }) {
  return (
    <SocialHeader ownAction>
      <div className="flex h-14 items-center gap-2 px-2 sm:px-4">
        <HeaderBack to={HOME} label={t('Music')} />
        <h1 dir="auto" className="min-w-0 flex-1 truncate font-display text-xl font-bold">{name}</h1>
        {children}
      </div>
    </SocialHeader>
  );
}
