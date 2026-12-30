import { CloudSun, GripVertical, Image, Link2, Loader2, Mail, Music, Plus, Trash2, Type, Upload, Video, Wallet } from 'lucide-react';
import { Reorder, useDragControls } from 'motion/react';
import { type ChangeEvent, type Dispatch, type KeyboardEvent, type SetStateAction, useId, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { t, tf } from '@/lib/i18n';
import { openPhoto } from '@/lib/media/compress';
import { MAX_FIELDS } from '@/lib/profileExtras';
import { FIELD_KINDS, type FieldDraft, type FieldKind, fieldProblem, isMediaField, newField, TICKERS, walletName } from '@/lib/profileFields';
import { cn } from '@/lib/utils';
import { nip19 } from 'nostr-tools';

interface Look { name: string; icon: typeof Music; title?: string; value: string; accept?: string }
const LOOKS: Record<FieldKind, Look> = {
  music: { name: t('Music'), icon: Music, title: t('Title'), value: 'https://…/song.mp3', accept: 'audio/*,.mp3,.m4a,.ogg,.opus,.flac,.wav' },
  photo: { name: t('Photo'), icon: Image, title: t('Title'), value: 'https://…/photo.jpg', accept: 'image/*,.heic,.heif' },
  video: { name: t('Video'), icon: Video, title: t('Title'), value: 'https://…/video.mp4', accept: 'video/*' },
  email: { name: t('Email'), icon: Mail, value: 'you@example.com' },
  wallet: { name: t('Wallet'), icon: Wallet, value: t('Address') },
  link: { name: t('Link'), icon: Link2, title: t('Label'), value: 'https://' },
  weather: { name: t('Weather'), icon: CloudSun, value: 'npub1…' },
  text: { name: t('Custom'), icon: Type, title: t('Label'), value: t('Text') },
};

/** The lines someone adds to their profile, one box each in the order they are shown, and a chip for every kind there is. */
export function ProfileFieldsEditor({ drafts, onChange, onUploading }: {
  drafts: readonly FieldDraft[];
  onChange: Dispatch<SetStateAction<FieldDraft[]>>;
  /** Counts uploads under way: +1 when one starts, -1 when it ends. */
  onUploading: (change: 1 | -1) => void;
}) {
  const station = useChatSettings().settings.weatherStation;
  const nextId = useRef(drafts.reduce((most, { id }) => Math.max(most, id), -1) + 1);
  const [added, setAdded] = useState<number>();
  const add = (kind: FieldKind) => {
    const id = nextId.current++;
    setAdded(id);
    onChange((current) => [...current, newField(kind, id, kind === 'weather' && station ? nip19.npubEncode(station) : '')]);
  };
  // By id: a line's own object changes with every letter typed in it.
  const sort = (ids: number[]) => onChange((current) => [...current].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)));
  const step = (from: number, by: -1 | 1) => {
    const ids = drafts.map(({ id }) => id);
    if (ids[from + by] === undefined) return;
    [ids[from], ids[from + by]] = [ids[from + by], ids[from]];
    sort(ids);
  };
  return (
    <div className="space-y-3">
      <Reorder.Group as="ul" axis="y" values={drafts.map(({ id }) => id)} onReorder={sort} aria-label={t('Profile fields')} className="space-y-3 empty:hidden">
      {drafts.map((draft, index) => (
        <FieldBox key={draft.id} draft={draft} fresh={draft.id === added} onUploading={onUploading}
          onStep={drafts.length > 1 ? (by) => step(index, by) : undefined}
          onChange={(change) => onChange((current) => current.map((other) => other.id === draft.id ? { ...other, ...change } : other))}
          onRemove={() => onChange((current) => current.filter((other) => other.id !== draft.id))} />
      ))}
      </Reorder.Group>
      {drafts.length < MAX_FIELDS && (
        <div role="group" aria-label={t('Add a line')} className="flex flex-wrap gap-2">
          {FIELD_KINDS.map((kind) => (
            <Button key={kind} type="button" variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => add(kind)}><Plus /> {LOOKS[kind].name}</Button>
          ))}
        </div>
      )}
    </div>
  );
}

function FieldBox({ draft, fresh, onStep, onChange, onRemove, onUploading }: {
  /** Moves the box up or down by one. Left out when it is the only one. */
  onStep?: (by: -1 | 1) => void;
  draft: FieldDraft; fresh: boolean; onChange: (change: Partial<FieldDraft>) => void; onRemove: () => void; onUploading: (change: 1 | -1) => void;
}) {
  const id = useId();
  const upload = useUploadFile();
  const { toast } = useToast();
  const picker = useRef<HTMLInputElement>(null);
  const controls = useDragControls();
  const handle = useRef<HTMLButtonElement>(null);
  const { kind } = draft;
  const { name, icon: Icon, title, value, accept } = LOOKS[kind];
  const problem = fieldProblem(draft);
  const tickers = Object.entries(TICKERS).map(([ticker, coin]) => ({ value: `$${ticker}`, label: `${coin.name} (${ticker})` }));

  const send = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen) return;
    onUploading(1);
    try {
      const tags = await upload.mutateAsync(kind === 'photo' ? await openPhoto(chosen) : chosen);
      const url = tags.find(([tag]) => tag === 'url')?.[1];
      if (!url) throw new Error(t('The server did not return a link.'));
      onChange({ value: url });
    } catch (error) {
      toast({ title: t('Upload failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      onUploading(-1);
    }
  };

  const move = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    onStep?.(event.key === 'ArrowUp' ? -1 : 1);
    // The browser drops the focus of a box that changes its place.
    requestAnimationFrame(() => handle.current?.focus());
  };

  return (
    <Reorder.Item as="li" value={draft.id} layout="position" dragListener={false} dragControls={controls} className="relative rounded-xl bg-background">
    <div role="group" aria-label={name} className={cn('rounded-xl border p-2', problem && 'border-destructive')}>
      <div className="flex min-h-9 items-center gap-2 ps-1.5">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 text-sm font-medium">{name}</span>
        <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full pointer-coarse:size-11" aria-label={tf('Remove {name}', { name })} onClick={onRemove}><Trash2 /></Button>
        {onStep && (
          <button ref={handle} type="button" aria-label={tf('Move {name}', { name })} title={t('Drag to move')} onPointerDown={(event) => controls.start(event)} onKeyDown={move}
            className="grid size-9 shrink-0 cursor-grab touch-none place-items-center rounded-full text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing pointer-coarse:size-11">
            <GripVertical aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
      <div className="mt-1 flex flex-wrap gap-2">
        {title && <Input value={draft.title} maxLength={60} dir="auto" autoFocus={fresh} placeholder={isMediaField(kind) ? `${title} ${t('(optional)')}` : title} aria-label={title}
          className="h-11 rounded-lg sm:w-2/5" onChange={(event) => onChange({ title: event.target.value })} />}
        {kind === 'wallet' && (
          <Combobox value={draft.title} aria-label={t('Currency')} searchable className="h-11 w-full rounded-lg sm:w-2/5" onValueChange={(ticker) => onChange({ title: ticker })}
            options={tickers.some((option) => option.value === draft.title) ? tickers : [{ value: draft.title, label: walletName(draft.title) }, ...tickers]} />
        )}
        <div className="flex min-w-48 flex-1 gap-2">
          <Input value={draft.value} maxLength={2000} dir={kind === 'text' ? 'auto' : 'ltr'} autoFocus={fresh && !title} placeholder={value} aria-label={kind === 'text' ? t('Text') : kind === 'email' || kind === 'wallet' ? t('Address') : kind === 'weather' ? t('Weather station') : t('Link')}
            inputMode={kind === 'email' ? 'email' : kind === 'text' ? undefined : 'url'} autoCapitalize={kind === 'text' ? undefined : 'off'} spellCheck={kind === 'text'}
            aria-invalid={!!problem} aria-describedby={problem ? `${id}-problem` : undefined} className="h-11 min-w-0 flex-1 rounded-lg" onChange={(event) => onChange({ value: event.target.value })} />
          {accept && <>
            <Button type="button" variant="outline" size="icon" className="size-11 shrink-0 rounded-lg" aria-label={t('Upload')} title={t('Upload')} disabled={upload.isPending} onClick={() => picker.current?.click()}>
              {upload.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Upload />}
            </Button>
            <input ref={picker} type="file" accept={accept} className="hidden" tabIndex={-1} onChange={(event) => void send(event)} />
          </>}
        </div>
      </div>
      {problem && <p id={`${id}-problem`} className="mt-1.5 px-1 text-xs text-destructive">{problem}</p>}
    </div>
    </Reorder.Item>
  );
}
