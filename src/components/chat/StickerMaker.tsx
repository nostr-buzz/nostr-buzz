import { ImagePlus, Loader2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useEmojiCollection } from '@/hooks/useEmojiCollection';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { type CustomEmoji, parseEmojiPackAddress } from '@/lib/customEmoji';
import { collectEmojiPacks } from '@/lib/emojiPacks';
import { t, tf } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

const TYPES = ['image/png', 'image/webp', 'image/gif', 'image/jpeg', 'image/avif'];
/** A sticker's longest side, like other messengers. */
const EDGE = 512;
const MAX_AT_ONCE = 40;
const MAX_BYTES = 8 * 1024 * 1024;
const NEW_PACK = 'new';
const NOBODY: ReadonlySet<string> = new Set();

interface Item {
  id: string;
  file: File;
  preview: string;
  name: string;
  /** Where it was uploaded, kept so a second try doesn't upload it again. */
  url?: string;
}

/** A shortcode from a file name: letters, numbers, hyphens and underscores. */
function codeOf(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32) || 'sticker';
}

function unique(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  let n = 2;
  while (taken.has(`${name}_${n}`)) n++;
  return `${name}_${n}`;
}

/** A picture that moves: a GIF, a WebP with the animation flag in its VP8X header, a PNG with an `acTL` chunk before its pixels, or an AVIF sequence. */
async function moves(file: File): Promise<boolean> {
  if (file.type === 'image/gif') return true;
  const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  const word = (at: number) => String.fromCharCode(...head.subarray(at, at + 4));
  if (file.type === 'image/webp') return head.length > 20 && word(12) === 'VP8X' && (head[20] & 0x02) !== 0;
  if (file.type === 'image/avif') return word(4) === 'ftyp' && word(8) === 'avis';
  if (file.type !== 'image/png') return false;
  const view = new DataView(head.buffer);
  for (let at = 8; at + 8 <= head.length; at += 12 + view.getUint32(at)) {
    if (word(at + 4) === 'acTL') return true;
    if (word(at + 4) === 'IDAT') return false;
  }
  return false;
}

/**
 * A still picture becomes a 512 px WebP that keeps its clear background. A moving one
 * goes up as it is, so it keeps moving.
 */
async function toSticker(file: File): Promise<File> {
  if (typeof createImageBitmap === 'undefined' || await moves(file)) return file;
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && (file.type === 'image/png' || file.type === 'image/webp') && file.size <= 300 * 1024) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.9));
    // A browser that can't write WebP answers with a PNG, which keeps the clear background too.
    if (!blob) return file;
    const extension = blob.type === 'image/webp' ? 'webp' : 'png';
    return new File([blob], `${codeOf(file.name)}.${extension}`, { type: blob.type });
  } finally {
    bitmap.close();
  }
}

/** Turns pictures and GIFs into stickers of a pack, and puts the pack in the picker. */
export default function StickerMaker({ onClose }: { onClose: () => void }) {
  const collection = useEmojiCollection();
  const { owner, action } = collection;
  const upload = useUploadFile();
  const { toast } = useToast();
  const mine = useMemo(() => collectEmojiPacks(collection.packs, NOBODY).filter(pack => pack.event.pubkey === owner), [collection.packs, owner]);
  const [items, setItems] = useState<Item[]>([]);
  const [choice, setChoice] = useState(NEW_PACK);
  const [title, setTitle] = useState('');
  const [done, setDone] = useState<number>();
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const busy = done !== undefined;
  const pack = mine.find(item => item.address === choice);

  // Previews are freed when the window goes.
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const urls = previews.current;
    return () => { for (const url of urls) URL.revokeObjectURL(url); };
  }, []);

  const add = (files: File[]) => {
    setError('');
    const good = files.filter(file => TYPES.includes(file.type) && file.size <= MAX_BYTES);
    if (good.length < files.length) setError(t('Some files were skipped: pictures and GIFs up to 8 MB.'));
    setItems(current => {
      const taken = new Set(current.map(item => item.name));
      const next = [...current];
      for (const file of good.slice(0, Math.max(0, MAX_AT_ONCE - current.length))) {
        const name = unique(codeOf(file.name), taken);
        taken.add(name);
        const preview = URL.createObjectURL(file);
        previews.current.add(preview);
        next.push({ id: crypto.randomUUID(), file, preview, name });
      }
      return next;
    });
  };

  const names = items.map(item => item.name.trim());
  const badName = names.some(name => !name || /[^A-Za-z0-9_-]/.test(name)) || new Set(names).size !== names.length;
  const ready = items.length > 0 && !badName && (pack !== undefined || title.trim().length > 0) && !!owner;

  const create = async () => {
    if (!ready || !owner) return;
    setError('');
    setDone(0);
    try {
      const made: CustomEmoji[] = [];
      const taken = new Set((pack?.emojis ?? []).map(emoji => emoji.shortcode));
      for (const [index, item] of items.entries()) {
        let url = item.url;
        if (!url) {
          const tags = await upload.mutateAsync(await toSticker(item.file));
          url = sanitizeUrl(tags.find(([key]) => key === 'url')?.[1]);
          if (!url) throw new Error(t('Could not upload image.'));
          const uploaded = url;
          setItems(current => current.map(entry => entry.id === item.id ? { ...entry, url: uploaded } : entry));
        }
        const shortcode = unique(item.name.trim(), taken);
        taken.add(shortcode);
        made.push({ shortcode, url });
        setDone(index + 1);
      }
      const identifier = pack ? parseEmojiPackAddress(pack.address)?.identifier ?? crypto.randomUUID() : crypto.randomUUID();
      await action.mutateAsync({ type: 'pack', identifier, title: pack ? pack.title : title.trim(), emojis: [...(pack?.emojis ?? []), ...made], original: pack });
      const item = ['a', `30030:${owner}:${identifier}`];
      if (!collection.has(item)) await action.mutateAsync({ type: 'library', item, add: true });
      toast({ title: made.length === 1 ? t('Sticker added') : tf('{n} stickers added', { n: made.length }) });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Could not update'));
    } finally {
      setDone(undefined);
    }
  };

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Create stickers')}</DialogTitle>
          <DialogDescription>{t('Pictures and GIFs become stickers in a pack anyone can use.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <input ref={picker} type="file" multiple hidden accept={TYPES.join(',')}
            onChange={event => { add([...event.target.files ?? []]); event.target.value = ''; }} />
          <button type="button" disabled={busy || items.length >= MAX_AT_ONCE} onClick={() => picker.current?.click()}
            onDragOver={event => { event.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={event => { event.preventDefault(); setOver(false); if (!busy) add([...event.dataTransfer.files]); }}
            className={cn(
              'flex w-full flex-col items-center gap-2 rounded-xl border border-dashed px-4 text-center transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50',
              items.length ? 'py-4' : 'py-10', over && 'border-primary bg-primary/10',
            )}>
            <span className="grid size-11 place-items-center rounded-full bg-primary text-primary-foreground"><ImagePlus aria-hidden="true" className="size-5" /></span>
            <span className="font-semibold">{items.length ? t('Add more') : t('Choose pictures or GIFs')}</span>
            {!items.length && <span className="text-sm text-muted-foreground">{t('PNG, WebP, JPEG or GIF. A clear background stays clear.')}</span>}
          </button>

          {items.length > 0 && (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {items.map((item, index) => (
                <li key={item.id} className="pop-in relative min-w-0">
                  <div className="grid aspect-square place-items-center overflow-hidden rounded-xl bg-muted p-2">
                    <img src={item.preview} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
                    {busy && done !== undefined && index >= done && (
                      <span className="absolute inset-x-0 top-0 grid aspect-square place-items-center rounded-xl bg-background/60">
                        {index === done && <Loader2 aria-hidden="true" className="size-6 motion-safe:animate-spin" />}
                      </span>
                    )}
                  </div>
                  <Input value={item.name} dir="ltr" maxLength={32} disabled={busy} aria-label={t('Sticker name')}
                    aria-invalid={!item.name.trim() || /[^A-Za-z0-9_-]/.test(item.name.trim()) || names.filter(name => name === item.name.trim()).length > 1}
                    onChange={event => setItems(current => current.map(entry => entry.id === item.id ? { ...entry, name: event.target.value } : entry))}
                    className="mt-1 h-8 px-2 text-center text-sm" />
                  {!busy && (
                    <button type="button" aria-label={`${t('Remove')} ${item.name}`}
                      onClick={() => setItems(current => current.filter(entry => entry.id !== item.id))}
                      className="absolute end-1 top-1 grid size-7 place-items-center rounded-full bg-background/90 shadow-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                      <X aria-hidden="true" className="size-4" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {badName && items.length > 0 && <p className="text-sm text-muted-foreground">{t('Names use English letters, numbers, - and _, each one once.')}</p>}

          <div className="space-y-2">
            {mine.length > 0 && (
              <label className="block space-y-1 text-sm font-medium">{t('Pack')}
                <Select value={choice} onValueChange={setChoice} disabled={busy}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NEW_PACK}>{t('New pack')}</SelectItem>
                    {mine.map(item => <SelectItem key={item.address} value={item.address}>{item.title}</SelectItem>)}
                  </SelectContent>
                </Select>
              </label>
            )}
            {!pack && (
              <label className="block space-y-1 text-sm font-medium">{t('Pack name')}
                <Input value={title} onChange={event => setTitle(event.target.value)} maxLength={100} disabled={busy} dir="auto" />
              </label>
            )}
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button disabled={!ready || busy} onClick={() => void create()}>
            {busy && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
            {busy ? tf('Uploading {done} of {total}', { done: Math.min((done ?? 0) + 1, items.length), total: items.length })
              : items.length > 1 ? tf('Create {n} stickers', { n: items.length }) : t('Create sticker')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
