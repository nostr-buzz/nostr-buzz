import { Ellipsis, ExternalLink, Heart, ListEnd, ListPlus, ListStart, ListX, Pencil, Trash2, Upload } from 'lucide-react';
import { Suspense, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { t, tf } from '@/lib/i18n';
import { isLiked, toggleLiked, useMyMusic } from '@/lib/media/myMusic';
import { enqueue, type Track } from '@/lib/media/player';
import { cn } from '@/lib/utils';
import { lazy } from '@/lib/lazy';

const SongDialog = lazy(() => import('@/components/media/SongDialogs'));

export type SongDialogKind = 'playlist' | 'edit' | 'publish' | 'delete';

/** Likes a song, or takes that back. Kept on this device. */
function useLike(track: Track) {
  const music = useMyMusic(useCurrentUser().user?.pubkey);
  const { toast } = useToast();
  const toggle = () => void toggleLiked(track).catch((error: Error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }));
  return { liked: isLiked(music, track.key), toggle };
}

export function LikeButton({ track, className }: { track: Track; className?: string }) {
  const { liked, toggle } = useLike(track);
  if (track.talk) return null;
  return (
    <Button type="button" variant="ghost" size="icon" aria-pressed={liked} aria-label={t('Like')} title={liked ? t('Unlike') : t('Like')} className={cn('rounded-full pointer-coarse:size-11', className)} onClick={toggle}>
      <Heart className={cn('motion-safe:transition-[scale,color]', liked && 'scale-110 fill-rose-500 text-rose-500')} />
    </Button>
  );
}

/** Everything that can be done with a song. */
export function SongMenu({ track, onRemove, removeLabel = t('Remove from playlist'), onLeave, className }: {
  track: Track;
  onRemove?: () => void;
  removeLabel?: string;
  /** Before another page opens, for a player that covers it. */
  onLeave?: () => void;
  className?: string;
}) {
  const { liked, toggle } = useLike(track);
  const navigate = useNavigate();
  const { toast } = useToast();
  const [dialog, setDialog] = useState<SongDialogKind>();
  const add = (where: 'next' | 'end') => {
    enqueue([track], where);
    toast({ title: where === 'next' ? t('Plays next') : t('Added to the queue') });
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className={cn('shrink-0 rounded-full text-muted-foreground pointer-coarse:size-11', className)} aria-label={tf('More for {title}', { title: track.title })}><Ellipsis /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52 [&_[role=menuitem]]:min-h-9 pointer-coarse:[&_[role=menuitem]]:min-h-11">
          <DropdownMenuItem onSelect={() => add('next')}><ListStart /> {t('Play next')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => add('end')}><ListEnd /> {t('Add to queue')}</DropdownMenuItem>
          {!track.talk && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={toggle}><Heart className={cn(liked && 'fill-rose-500 text-rose-500')} /> {liked ? t('Unlike') : t('Like')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog('playlist')}><ListPlus /> {t('Add to playlist')}</DropdownMenuItem>
            </>
          )}
          {(track.to || track.file || onRemove) && <DropdownMenuSeparator />}
          {track.to && <DropdownMenuItem onSelect={() => { onLeave?.(); navigate(track.to); }}><ExternalLink /> {t('Open its page')}</DropdownMenuItem>}
          {onRemove && <DropdownMenuItem onSelect={onRemove}><ListX /> {removeLabel}</DropdownMenuItem>}
          {track.file && (
            <>
              <DropdownMenuItem onSelect={() => setDialog('edit')}><Pencil /> {t('Edit')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog('publish')}><Upload /> {t('Publish')}</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => setDialog('delete')}><Trash2 /> {t('Delete')}</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog && <Suspense fallback={null}><SongDialog kind={dialog} track={track} onClose={() => setDialog(undefined)} onLeave={onLeave} /></Suspense>}
    </>
  );
}
