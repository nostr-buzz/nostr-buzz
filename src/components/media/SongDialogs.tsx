import { Check, Loader2, Plus } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { SongDialogKind } from '@/components/media/SongMenu';
import { Cover } from '@/components/media/Cover';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { usePublishLibrary } from '@/hooks/useLibrary';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { openSignIn } from '@/lib/globalSignIn';
import { t, tf } from '@/lib/i18n';
import { addToMyPlaylist, createPlaylist, deleteSong, editSong, songOf, useMyMusic } from '@/lib/media/myMusic';
import type { Track } from '@/lib/media/player';
import { itemRoute } from '@/lib/social/library';
import { trackForm } from '@/lib/social/libraryForms';

interface Props { track: Track; onClose: () => void; onLeave?: () => void }

export default function SongDialog({ kind, ...props }: Props & { kind: SongDialogKind }) {
  switch (kind) {
    case 'playlist': return <ToPlaylist {...props} />;
    case 'edit': return <EditSong {...props} />;
    case 'publish': return <PublishSong {...props} />;
    case 'delete': return <DeleteSong {...props} />;
  }
}

function useFailed() {
  const { toast } = useToast();
  return (error: unknown) => void toast({ title: t('Could not save'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
}

function ToPlaylist({ track, onClose }: Props) {
  const { playlists } = useMyMusic(useCurrentUser().user?.pubkey);
  const [name, setName] = useState('');
  const { toast } = useToast();
  const failed = useFailed();
  const done = (list: string) => { toast({ title: tf('Added to {name}', { name: list }) }); onClose(); };
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) void createPlaylist(name, [track]).then((list) => done(list.name), failed);
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{t('Add to playlist')}</DialogTitle><DialogDescription>{t('Only you see it, on this device.')}</DialogDescription></DialogHeader>
        <DialogBody className="space-y-4">
          <form onSubmit={create} className="flex gap-2">
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} dir="auto" aria-label={t('New playlist')} placeholder={t('New playlist')} className="min-w-0 flex-1" />
            <Button type="submit" disabled={!name.trim()}><Plus /> {t('Create')}</Button>
          </form>
          {playlists.length > 0 && (
            <ul aria-label={t('Playlists')} className="divide-y rounded-2xl border">
              {playlists.map((list) => {
                const inside = list.tracks.some(({ key }) => key === track.key);
                return (
                  <li key={list.id} className="flex min-h-16 items-center gap-3 px-3 py-2">
                    <Cover tracks={list.tracks} seed={list.id} className="size-11 rounded-lg" />
                    <span className="min-w-0 flex-1">
                      <span dir="auto" className="block truncate font-medium">{list.name}</span>
                      <span className="block text-sm text-muted-foreground">{tf('{n} songs', { n: list.tracks.length })}</span>
                    </span>
                    <Button type="button" variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11" disabled={inside} aria-label={tf('Add to {name}', { name: list.name })}
                      onClick={() => void addToMyPlaylist(list.id, [track]).then(() => done(list.name), failed)}>{inside ? <><Check /> {t('Added')}</> : t('Add')}</Button>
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

function EditSong({ track, onClose }: Props) {
  const song = songOf(track);
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(song?.artist ?? '');
  const [album, setAlbum] = useState(song?.album ?? '');
  const id = useId();
  const failed = useFailed();
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (title.trim() && track.file) void editSong(track.file, { title, artist, album }).then(onClose, failed);
  };
  const fields = [
    { name: t('Title'), value: title, set: setTitle }, { name: t('Artist'), value: artist, set: setArtist }, { name: t('Album'), value: album, set: setAlbum },
  ];
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{t('Edit song')}</DialogTitle><DialogDescription className="sr-only">{track.title}</DialogDescription></DialogHeader>
        <DialogBody>
          <form id={id} onSubmit={save} className="space-y-4">
            {fields.map((field, index) => (
              <div key={field.name} className="space-y-2">
                <Label htmlFor={`${id}${index}`}>{field.name}</Label>
                <Input id={`${id}${index}`} dir="auto" maxLength={200} value={field.value} onChange={(event) => field.set(event.target.value)} />
              </div>
            ))}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" form={id} disabled={!title.trim()}>{t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteSong({ track, onClose }: Props) {
  const failed = useFailed();
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Delete this song?')}</AlertDialogTitle>
          <AlertDialogDescription>{tf('“{title}” leaves this device and your playlists.', { title: track.title })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => { if (track.file) void deleteSong(track.file).catch(failed); }}>{t('Delete')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const uploadedAt = (tags: string[][]) => tags.find(([name]) => name === 'url')?.[1] ?? '';

/** A song from this device, put on Nostr for everyone. */
function PublishSong({ track, onClose, onLeave }: Props) {
  const { user } = useCurrentUser();
  const upload = useUploadFile();
  const publish = usePublishLibrary();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const song = songOf(track);
  const send = async () => {
    if (!user || !song || busy) return;
    setBusy(true);
    try {
      const url = uploadedAt(await upload.mutateAsync(new File([song.file], song.name, { type: song.file.type })));
      const image = song.cover ? uploadedAt(await upload.mutateAsync(new File([song.cover], 'cover.jpg', { type: song.cover.type }))) : '';
      const template = trackForm().build({ title: song.title, artist: song.artist ?? t('Unknown artist'), album: song.album ?? '', url, image }, { pubkey: user.pubkey });
      if (song.duration) template.tags.push(['duration', String(Math.round(song.duration))]);
      const event = await publish.mutateAsync({ template });
      toast({ title: t('Published') });
      onClose();
      onLeave?.();
      navigate(itemRoute(event));
    } catch (error) {
      toast({ title: t('Could not publish'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Publish this song?')}</DialogTitle>
          <DialogDescription>{t('Everyone can hear it. Share only music you may share.')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex items-center gap-4 rounded-2xl border p-3">
            <Cover tracks={[track]} seed={track.key} className="size-16 rounded-xl" />
            <span className="min-w-0"><span dir="auto" className="block truncate font-semibold">{track.title}</span><span dir="auto" className="block truncate text-muted-foreground">{track.artist}</span></span>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('Cancel')}</Button>
          {user ? <Button type="button" disabled={busy || !song} onClick={() => void send()}>{busy && <Loader2 className="motion-safe:animate-spin" />} {t('Publish')}</Button>
            : <Button type="button" onClick={() => { onClose(); openSignIn(); }}>{t('Log in')}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
