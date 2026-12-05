import { ImagePlus, Plus, X } from 'lucide-react';
import { useRef, useState } from 'react';

import { EmojiImage } from '@/components/CustomEmoji';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useUploadFile } from '@/hooks/useUploadFile';
import { type CustomEmoji, parseEmojiPackAddress, readCustomEmoji } from '@/lib/customEmoji';
import { type EmojiPack } from '@/lib/emojiPacks';
import { t } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';

interface Props {
  pack?: EmojiPack;
  busy: boolean;
  onClose(): void;
  onSave(identifier: string, title: string, emojis: CustomEmoji[]): Promise<void>;
}

export function EmojiPackEditor({ pack, busy, onClose, onSave }: Props) {
  const [identifier] = useState(() => pack ? parseEmojiPackAddress(pack.address)!.identifier : crypto.randomUUID());
  const [title, setTitle] = useState(pack?.title ?? '');
  const [entries, setEntries] = useState<CustomEmoji[]>(pack?.emojis ?? []);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const upload = useUploadFile();
  const locked = busy || upload.isPending;

  function pendingEntry() {
    const [emoji] = readCustomEmoji([['emoji', name.trim(), url.trim()]]);
    if (!emoji) throw new Error(t('Use a shortcode with letters, numbers, hyphens or underscores and an HTTPS image URL.'));
    if (entries.some(item => item.shortcode === emoji.shortcode)) throw new Error(t('This shortcode is already in the pack.'));
    return emoji;
  }

  async function submit(publish: boolean) {
    setError('');
    try {
      const hasPendingEntry = Boolean(name.trim() || url.trim());
      const next = hasPendingEntry || !publish ? [...entries, pendingEntry()] : entries;
      if (publish) {
        await onSave(identifier, title.trim(), next);
        onClose();
      } else {
        setEntries(next); setName(''); setUrl('');
        input.current?.focus();
      }
    } catch (err) { setError(err instanceof Error ? err.message : t('Could not update')); }
  }

  return <Dialog open onOpenChange={open => { if (!open && !locked) onClose(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{pack ? t('Edit pack') : t('Create emoji pack')}</DialogTitle>
        <DialogDescription>{t('Publish a pack that anyone on Nostr can use.')}</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <label className="block space-y-1 text-sm font-medium">{t('Pack name')}
          <Input value={title} onChange={e => setTitle(e.target.value)} maxLength={100} disabled={locked} dir="auto" />
        </label>
        {entries.length > 0 && <ul className="grid grid-cols-1 gap-2">{entries.map(emoji =>
          <li key={emoji.shortcode} className="flex max-w-full items-center gap-2 rounded-xl bg-muted ps-2">
            <span className="text-xl"><EmojiImage emoji={emoji} quiet /></span><bdi className="min-w-0 flex-1 truncate text-sm">{emoji.shortcode}</bdi>
            <Button variant="ghost" size="icon" disabled={locked} aria-label={t('Remove') + ' ' + emoji.shortcode}
              onClick={() => setEntries(entries.filter(item => item !== emoji))}><X /></Button>
          </li>)}</ul>}
        <label className="block space-y-1 text-sm font-medium">{t('Shortcode')}
          <Input ref={input} value={name} onChange={e => setName(e.target.value)} dir="ltr" placeholder="PepeWhy" disabled={locked} />
        </label>
        <label className="block space-y-1 text-sm font-medium">{t('Image URL')}
          <Input value={url} type="url" dir="ltr" onChange={e => setUrl(e.target.value)} placeholder="https://…" disabled={locked} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative inline-flex h-10 items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-accent focus-within:ring-2 focus-within:ring-ring">
            <ImagePlus className="size-4" />{upload.isPending ? t('Uploading…') : t('Upload image')}
            <input className="absolute inset-0 w-full cursor-pointer opacity-0" type="file" disabled={locked}
              aria-label={t('Upload image')} accept="image/png,image/webp,image/gif,image/jpeg,image/avif" onChange={async e => {
                const file = e.target.files?.[0]; e.target.value = '';
                if (!file) return;
                setError('');
                try {
                  if (!['image/png', 'image/webp', 'image/gif', 'image/jpeg', 'image/avif'].includes(file.type)) throw new Error(t('Choose an image file.'));
                  const tags = await upload.mutateAsync(file);
                  const image = sanitizeUrl(tags.find(([k]) => k === 'url')?.[1]);
                  if (!image) throw new Error(t('Could not upload image.'));
                  setUrl(image);
                  setName(prev => prev || file.name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]+/g, '_'));
                } catch (err) { setError(err instanceof Error ? err.message : t('Could not upload image.')); }
              }} />
          </label>
          <Button variant="secondary" disabled={locked || !name.trim() || !url.trim()} onClick={() => void submit(false)}>
            <Plus />{t('Add emoji')}
          </Button>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogBody>
      <DialogFooter><Button disabled={locked || !title.trim() || (!entries.length && !(name.trim() && url.trim()))}
        onClick={() => void submit(true)}>{busy ? t('Publishing…') : t('Publish pack')}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
