import type { NostrEvent } from '@nostrify/nostrify';
import { ArrowUpDown, ListPlus, Loader2, Play, Plus } from 'lucide-react';
import { type FormEvent, type ReactNode, useMemo, useState } from 'react';

import { Artwork, TrackList } from '@/components/media/TrackPlayer';
import { OrderList } from '@/components/social/OrderList';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLibraryRelated, usePublishLibrary } from '@/hooks/useLibrary';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import { playTrack, type Track } from '@/lib/media/player';
import { sanitizeUrl } from '@/lib/sanitize';
import { addressOf, MUSIC_TRACK, parseAddress, PLAYLIST, tagOf } from '@/lib/social/library';
import { playlistForm } from '@/lib/social/libraryForms';
import { isAlbum, MAX_TRACKS, playlistAddresses, trackFilters, trackOf, withTracks } from '@/lib/social/music';

const pill = 'rounded-full pointer-coarse:h-11';

const Bar = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3 sm:px-6">{children}</div>;

/** The songs of an album or a playlist, in its order. */
export function PlaylistSongs({ event }: { event: NostrEvent }) {
  const me = useCurrentUser().user?.pubkey;
  const addresses = useMemo(() => playlistAddresses(event), [event]);
  const filters = useMemo(() => trackFilters(addresses), [addresses]);
  const { events, isLoading } = useLibraryRelated(`songs:${event.id}`, filters);
  const [arranging, setArranging] = useState(false);
  const songs = useMemo(() => {
    const byAddress = new Map(events.map((item) => [addressOf(item), trackOf(item)]));
    return addresses.flatMap((address) => byAddress.get(address) ?? []);
  }, [events, addresses]);
  const missing = addresses.length - songs.length;
  return (
    <>
      <Bar>
        <Button size="sm" className={pill} disabled={!songs.length} onClick={() => playTrack(songs[0], songs)}><Play className="fill-current" /> {t('Play all')}</Button>
        {me === event.pubkey && addresses.length > 0 && <Button variant="outline" size="sm" className={pill} disabled={isLoading} onClick={() => setArranging(true)}><ArrowUpDown /> {t('Arrange')}</Button>}
      </Bar>
      <section aria-label={t('Songs')} className="border-b px-2 py-2 sm:px-4">
        {isLoading && !songs.length ? <div className="space-y-2 px-2 py-1">{addresses.slice(0, 6).map((address) => <Skeleton key={address} className="h-12 w-full rounded-xl" />)}</div>
          : songs.length > 0 && <TrackList tracks={songs} label={t('Songs')} />}
        {!addresses.length && <p className="px-2 py-6 text-center text-muted-foreground">{t('No songs yet. Open a song to add it.')}</p>}
        {!isLoading && missing > 0 && <p className="px-2 py-2 text-sm text-muted-foreground">{missing === 1 ? t("One song isn't on your relays.") : tf("{n} songs aren't on your relays.", { n: missing })}</p>}
      </section>
      {arranging && <ArrangeSongs event={event} addresses={addresses} songs={songs} onClose={() => setArranging(false)} />}
    </>
  );
}

function ArrangeSongs({ event, addresses, songs, onClose }: { event: NostrEvent; addresses: string[]; songs: readonly Track[]; onClose: () => void }) {
  const [order, setOrder] = useState(addresses);
  const publish = usePublishLibrary();
  const { toast } = useToast();
  // Songs that didn't load keep their place, under the only name known for them.
  const items = order.map((key) => ({ key, name: songs.find((song) => song.key === key)?.title ?? parseAddress(key)!.identifier }));
  const save = () => publish.mutate({ template: withTracks(event, order), base: event }, {
    onSuccess: onClose, onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !publish.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{t('Songs')}</DialogTitle><DialogDescription>{t('Choose their order.')}</DialogDescription></DialogHeader>
        <DialogBody>
          <OrderList items={items} label={t('Songs')} disabled={publish.isPending} render={({ name }) => <span dir="auto" className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>}
            onOrder={(next) => setOrder(next.map(({ key }) => key))} onRemove={({ key }) => setOrder(order.filter((one) => one !== key))} />
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={publish.isPending} onClick={onClose}>{t('Cancel')}</Button>
          <Button disabled={publish.isPending || order.join() === addresses.join()} onClick={save}>{publish.isPending && <Loader2 className="motion-safe:animate-spin" />} {t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Puts a song in one's own playlists. */
export function AddToPlaylist({ event }: { event: NostrEvent }) {
  const me = useCurrentUser().user?.pubkey;
  const [open, setOpen] = useState(false);
  if (!me || event.kind !== MUSIC_TRACK) return null;
  return (
    <Bar>
      <Button variant="outline" size="sm" className={pill} onClick={() => setOpen(true)}><ListPlus /> {t('Add to playlist')}</Button>
      {open && <PlaylistPicker me={me} song={event} onClose={() => setOpen(false)} />}
    </Bar>
  );
}

function PlaylistPicker({ me, song, onClose }: { me: string; song: NostrEvent; onClose: () => void }) {
  const address = addressOf(song)!;
  const filters = useMemo(() => [{ kinds: [PLAYLIST], authors: [me], limit: 100 }], [me]);
  const { events, isLoading, isError } = useLibraryRelated(`playlists:${me}`, filters);
  const own = events.filter((event) => event.pubkey === me);
  const publish = usePublishLibrary();
  const { toast } = useToast();
  const [name, setName] = useState('');
  const failed = (error: Error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' });
  const add = (list: NostrEvent) => {
    const songs = playlistAddresses(list);
    if (songs.length >= MAX_TRACKS) return failed(new Error(tf('At most {n} songs.', { n: MAX_TRACKS })));
    publish.mutate({ template: withTracks(list, [...songs, address]), base: list }, {
      onSuccess: () => { toast({ title: tf('Added to {name}', { name: tagOf(list, 'title') ?? t('Playlist') }) }); onClose(); }, onError: failed,
    });
  };
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || publish.isPending) return;
    const template = playlistForm().build({ title: name, type: 'playlist' }, { pubkey: me });
    template.tags.push(['a', address]);
    publish.mutate({ template }, { onSuccess: () => { toast({ title: tf('Added to {name}', { name: name.trim() }) }); onClose(); }, onError: failed });
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !publish.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{t('Add to playlist')}</DialogTitle><DialogDescription>{t('Anyone on Nostr can see it.')}</DialogDescription></DialogHeader>
        <DialogBody className="space-y-4">
          <form onSubmit={create} className="flex gap-2">
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} dir="auto" aria-label={t('New playlist')} placeholder={t('New playlist')} className="min-w-0 flex-1" />
            <Button type="submit" disabled={!name.trim() || publish.isPending}>{publish.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Plus />} {t('Create')}</Button>
          </form>
          {isLoading ? <div className="space-y-2"><Skeleton className="h-14 w-full rounded-xl" /><Skeleton className="h-14 w-full rounded-xl" /></div>
            : isError ? <p role="alert" className="text-sm text-destructive">{t("Couldn't load. Try again.")}</p>
              : own.length > 0 && (
                <ul aria-label={t('Playlists')} className="divide-y rounded-2xl border">
                  {own.map((list) => {
                    const songs = playlistAddresses(list);
                    const inside = songs.includes(address);
                    return (
                      <li key={list.id} className="flex min-h-14 items-center gap-3 px-3 py-2">
                        <Artwork src={sanitizeUrl(tagOf(list, 'image'))} className="size-10" />
                        <span className="min-w-0 flex-1">
                          <span dir="auto" className="block truncate font-medium">{tagOf(list, 'title')}</span>
                          <span className="block text-sm text-muted-foreground">{isAlbum(list) ? t('Album') : t('Playlist')} · {tf('{n} songs', { n: songs.length })}</span>
                        </span>
                        <Button type="button" variant="secondary" size="sm" className={pill} disabled={inside || publish.isPending} aria-label={tf('Add to {name}', { name: tagOf(list, 'title') ?? t('Playlist') })} onClick={() => add(list)}>{inside ? t('Added') : t('Add')}</Button>
                      </li>
                    );
                  })}
                </ul>
              )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
