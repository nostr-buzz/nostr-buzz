import { Check, EyeOff, Pencil, Plus, Sticker } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { EmojiImage } from '@/components/CustomEmoji';
import { EmojiPackEditor } from '@/components/EmojiPackEditor';
import { RelativeTime } from '@/components/RelativeTime';
import { LoginArea } from '@/components/auth/LoginArea';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { BlobImage } from '@/components/media/BlobMedia';
import { EmojiPackInteractions } from '@/components/social/ArticleInteractions';
import { SocialBlockMenu } from '@/components/social/SocialBlockMenu';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useEmojiCollection } from '@/hooks/useEmojiCollection';
import { useToast } from '@/hooks/useToast';
import type { CustomEmoji } from '@/lib/customEmoji';
import type { EmojiPack } from '@/lib/emojiPacks';
import { t, tf } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';
import { contentWarning } from '@/lib/social/notes';

type Collection = ReturnType<typeof useEmojiCollection>;
const previewLimit = 24;

export function EmojiCollectionEntry({ emoji, address, collection }: { emoji: CustomEmoji; address?: string; collection: Collection }) {
  const item = ['emoji', emoji.shortcode, emoji.url];
  if (address) item.push(address);
  const saved = collection.has(item);
  return <button type="button" disabled={!collection.owner || collection.busy} aria-pressed={saved}
    aria-label={(saved ? t('Remove emoji') : t('Add emoji')) + ' ' + emoji.shortcode}
    className="flex min-w-0 items-center gap-2 rounded-xl border bg-card px-3 py-2 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    onClick={() => void collection.change(item, !saved)}>
    <span className="shrink-0 text-2xl"><EmojiImage emoji={emoji} quiet /></span>
    <bdi className="flex-1 truncate text-sm" title={emoji.shortcode}>{emoji.shortcode}</bdi>
    {collection.owner && (saved ? <Check className="size-4 shrink-0" /> : <Plus className="size-4 shrink-0 text-muted-foreground" />)}
  </button>;
}

export function EmojiPackFeedCard({ pack }: { pack: EmojiPack }) {
  const collection = useEmojiCollection();
  return <EmojiPackCard key={pack.address + collection.owner} pack={pack} collection={collection} />;
}

export function EmojiPackCard({ pack, collection, hints = collection.relays }: { pack: EmojiPack; collection: Collection; hints?: readonly string[] }) {
  const [panel, setPanel] = useState<'view' | 'edit'>();
  const [limit, setLimit] = useState(60);
  const [revealed, setRevealed] = useState('');
  const { toast } = useToast();
  const { pubkey, created_at, tags } = pack.event;
  const saved = collection.addresses.includes(pack.address);
  const title = pack.title || t('Emoji pack');
  const count = tf('{count} emoji', { count: pack.emojis.length });
  const picture = sanitizeUrl(tags.find(([key]) => key === 'image' || key === 'picture')?.[1]);
  const about = tags.find(([key]) => key === 'about' || key === 'description')?.[1];
  const warning = contentWarning(pack.event);
  const hidden = !!warning && revealed !== pack.event.id;
  function open() { setLimit(60); setPanel('view'); }
  function togglePack() { void collection.change(['a', pack.address], !saved); }

  return <article className="min-w-0 border-b px-4 py-4 sm:px-6">
    <div className="mb-3 flex min-w-0 items-center gap-2">
      <Link to={'/' + nip19.npubEncode(pubkey)} className="flex min-w-0 items-center gap-3 rounded-lg focus-visible:ring-2 focus-visible:ring-ring">
        <UserAvatar pubkey={pubkey} className="size-10 shrink-0" />
        <span className="min-w-0">
          <AuthorName pubkey={pubkey} className="block truncate font-semibold" />
          <span className="block truncate text-xs text-muted-foreground">{t('Shared an emoji pack')}</span>
        </span>
      </Link>
      <RelativeTime seconds={created_at} className="ms-auto shrink-0 text-xs text-muted-foreground" />
      <SocialBlockMenu pubkey={pubkey} />
    </div>
    {hidden ? <Button variant="outline" className="max-w-full" onClick={() => setRevealed(pack.event.id)}><EyeOff /><bdi className="truncate">{warning}</bdi> · {t('Show pack')}</Button> : <>
      <button type="button" onClick={open} className="flex w-full min-w-0 items-center gap-3 rounded-lg text-start focus-visible:ring-2 focus-visible:ring-ring">
        {picture && <BlobImage src={picture} className="size-11 shrink-0 overflow-hidden rounded-xl bg-muted" imgClassName="size-full object-contain" fallback={<Sticker className="m-auto size-6" />} />}
        <span className="min-w-0"><bdi className="block truncate text-lg font-bold">{title}</bdi><span className="block text-xs text-muted-foreground">{count}</span></span>
      </button>
      {about && <p dir="auto" className="mt-1 line-clamp-2 text-sm wrap-anywhere text-muted-foreground">{about}</p>}
      <button type="button" onClick={open} aria-label={tf('View all {count} emoji', { count: pack.emojis.length })}
        className="mt-3 flex w-full flex-wrap items-center gap-1.5 rounded-2xl border bg-muted/45 p-3 text-2xl [--custom-emoji-size:1.25em] hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring">
        {pack.emojis.slice(0, previewLimit).map(emoji => <span key={emoji.shortcode} className="flex size-8 items-center justify-center" title={':' + emoji.shortcode + ':'}><EmojiImage emoji={emoji} quiet /></span>)}
        {pack.emojis.length > previewLimit && <bdi className="rounded-md bg-muted px-2 py-1 text-xs font-semibold">+{pack.emojis.length - previewLimit}</bdi>}
      </button>
      {collection.owner && <Button size="sm" className="mt-3 rounded-full" variant={saved ? 'secondary' : 'default'} aria-pressed={saved}
        disabled={collection.busy} onClick={togglePack}>{saved ? <Check /> : <Plus />}{saved ? t('In your collection') : t('Add to collection')}</Button>}
    </>}
    <EmojiPackInteractions pack={pack} hints={hints} />
    {panel === 'view' && <Dialog open onOpenChange={value => { if (!value) setPanel(undefined); }}>
      <DialogContent>
        <DialogHeader><DialogTitle className="pe-8"><bdi>{title}</bdi></DialogTitle><DialogDescription>{count}</DialogDescription></DialogHeader>
        <DialogBody><div className="grid grid-cols-1 gap-2">{pack.emojis.slice(0, limit).map(emoji =>
          <EmojiCollectionEntry key={emoji.shortcode} emoji={emoji} address={pack.address} collection={collection} />)}</div>
          {limit < pack.emojis.length && <Button className="mt-2 w-full" variant="ghost" onClick={() => setLimit(limit + 60)}>{t('Show more emoji')}</Button>}
        </DialogBody>
        <DialogFooter>
          {collection.owner === pubkey && <Button variant="outline" disabled={collection.busy} onClick={() => setPanel('edit')}><Pencil />{t('Edit pack')}</Button>}
          {collection.owner ? <Button variant={saved ? 'secondary' : 'default'} disabled={collection.busy} onClick={togglePack}>
            {saved ? <Check /> : <Plus />}{saved ? t('Remove pack') : t('Add pack to picker')}</Button> : <LoginArea />}
        </DialogFooter>
      </DialogContent>
    </Dialog>}
    {panel === 'edit' && <EmojiPackEditor pack={pack} busy={collection.action.isPending} onClose={() => setPanel(undefined)}
      onSave={async (identifier, name, emojis) => {
        await collection.action.mutateAsync({ type: 'pack', identifier, title: name, emojis, original: pack });
        toast({ title: t('Emoji pack published') });
      }} />}
  </article>;
}
