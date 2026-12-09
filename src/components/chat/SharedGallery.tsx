import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Image as ImageIcon, Link2, Lock, Music2, Newspaper, NotebookText, ShoppingBag, Video } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { RelativeTime } from '@/components/RelativeTime';
import { SharedPostSummary } from '@/components/chat/SharedPostCard';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useBlobUrl } from '@/hooks/useBlobUrl';
import { attachmentInfo, decryptedFileQuery } from '@/lib/dm/attachment';
import { sharedGallery, type GalleryItem, type GalleryTab } from '@/lib/dm/gallery';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { direction, t } from '@/lib/i18n';
import { MAX_THUMBNAIL_BYTES, peekBlobUrl } from '@/lib/media/blobs';
import { cn } from '@/lib/utils';

const tabs = [
  { value: 'media', label: t('Media'), empty: t('No photos or videos shared yet.') },
  { value: 'files', label: t('Files'), empty: t('No files shared yet.') },
  { value: 'links', label: t('Links'), empty: t('No links shared yet.') },
  { value: 'posts', label: t('Posts'), empty: t('No posts or articles shared yet.') },
] as const;

const kinds = {
  image: { icon: ImageIcon, label: t('Photo') },
  video: { icon: Video, label: t('Video') },
  audio: { icon: Music2, label: t('Audio') },
  file: { icon: FileText, label: t('File') },
  link: { icon: Link2, label: t('Link') },
  post: { icon: NotebookText, label: t('Note') },
  article: { icon: Newspaper, label: t('Article') },
  listing: { icon: ShoppingBag, label: t('Listing') },
};

function EncryptedThumbnail({ message }: { message: ChatMessage }) {
  const query = useQuery({ ...decryptedFileQuery(message, MAX_THUMBNAIL_BYTES), enabled: attachmentInfo(message).supported,
    retry: false, retryOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false });
  return query.data?.startsWith('blob:') ? <img src={query.data} alt="" className="size-full object-cover" /> : null;
}

/** Use cached media first. Only a tile intersecting the open gallery may start a small picture download. */
function GalleryPreview({ item, message }: { item: GalleryItem; message?: ChatMessage }) {
  const client = useQueryClient();
  const box = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting),
      { root: element.closest('[data-scroll-viewport]') });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const photo = item.imageCacheKey && peekBlobUrl(item.imageCacheKey, 'image');
  const cached = useSyncExternalStore(client.getQueryCache().subscribe, () => client.getQueryData<unknown>(['dm-file', item.messageId]));
  const inMemory = item.localPreview || (typeof cached === 'string' ? cached : undefined) || (item.videoCacheKey && peekBlobUrl(item.videoCacheKey, 'video'));
  // A video's size describes the movie, not its independently bounded poster.
  const small = item.bytes === undefined || item.bytes <= MAX_THUMBNAIL_BYTES;
  const plain = useBlobUrl(item.imageCacheKey, 'thumbnail', visible && !photo && !inMemory && (small || item.kind === 'video'));
  const picture = photo || plain.src;
  const src = picture || inMemory;
  return <span ref={box} aria-hidden="true" className="pointer-events-none absolute inset-0">
    {src?.startsWith('blob:') ? (item.kind === 'video' && !picture
      ? <video src={src} className="size-full object-cover" muted playsInline preload="metadata" onError={e => { e.currentTarget.hidden = true; }} />
      : <img src={src} className="size-full object-cover" alt="" loading="lazy" onError={e => { e.currentTarget.hidden = true; }} />)
      : visible && item.encrypted && item.kind === 'image' && item.bytes && small && message
        ? <EncryptedThumbnail message={message} /> : null}
  </span>;
}

const PAGE_SIZE = 36;

function GalleryItems({ items, messages, tab, previews, onSelect }: {
  items: GalleryItem[]; messages: ChatMessage[]; tab: GalleryTab; previews: boolean; onSelect: (id: string) => void;
}) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const media = tab === 'media';
  return <>
    <ul className={media ? 'grid grid-cols-2 gap-2 sm:grid-cols-3' : 'divide-y'}>
      {items.slice(0, limit).map(item => {
        const { icon: Icon, label } = kinds[item.kind];
        return <li key={item.key} className="min-w-0">
          <button type="button" onClick={() => onSelect(item.messageId)}
            className={cn('w-full min-w-0 rounded-xl text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring',
              media ? 'overflow-hidden border' : 'flex items-center gap-3 p-3')}>
            <span className={cn('relative grid shrink-0 place-items-center overflow-hidden bg-muted text-muted-foreground',
              media ? 'aspect-video w-full' : 'size-11 rounded-lg')}>
              <Icon className={media ? 'size-7' : 'size-5'} aria-hidden="true" />
              {media && previews && <GalleryPreview item={item} message={item.attachmentIndex === undefined ? undefined : messages[item.attachmentIndex]} />}
            </span>
            <span className={cn('block min-w-0', media ? 'p-2' : 'flex-1')}>
              <span dir="auto" className="block truncate font-semibold">{item.name || label}</span>
              {item.reference && <SharedPostSummary reference={item.reference} preview={previews} />}
              {item.name && item.kind !== 'link' && <span className="sr-only">{label} </span>}
              {item.detail && <span className="block truncate text-xs text-muted-foreground" dir="auto">{item.detail}</span>}
              <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                {item.encrypted && <><Lock className="size-3" aria-hidden="true" /><span className="sr-only">{t('Encrypted')} </span></>}
                <RelativeTime seconds={item.createdAt} compact interactive={false} />
              </span>
            </span>
          </button>
        </li>;
      })}
    </ul>
    {items.length > limit && <Button type="button" variant="outline" className="mt-4 min-h-11 w-full"
      onClick={() => setLimit(current => current + PAGE_SIZE)}>{t('Show more')}</Button>}
  </>;
}

export function SharedGallery({ conversation, blocked, onClose, onReturnFocus }: {
  conversation: Conversation; blocked: boolean; onClose: () => void; onReturnFocus: (messageId?: string) => void;
}) {
  const items = useMemo(() => sharedGallery(conversation.messages), [conversation.messages]);
  const { settings } = useChatSettings();
  const previews = !conversation.isRequest && !blocked && settings.linkPreviews;
  const selected = useRef<string>(undefined);
  const title = useRef<HTMLHeadingElement>(null);
  const select = (id: string) => { selected.current = id; onClose(); };
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent flush className="h-[min(80dvh,42rem)] gap-0 sm:max-w-xl"
      onOpenAutoFocus={event => { event.preventDefault(); title.current?.focus(); }}
      onCloseAutoFocus={event => { event.preventDefault(); onReturnFocus(selected.current); }}>
      <Tabs.Root defaultValue="media" dir={direction()} className="flex min-h-0 flex-1 flex-col">
        <DialogHeader className="gap-2 border-b px-4 pt-6 text-start sm:px-6">
          <DialogTitle ref={title} tabIndex={-1} className="outline-none">{t('Shared gallery')}</DialogTitle>
          <DialogDescription>{t('Select an item to go to its message.')}</DialogDescription>
          <Tabs.List aria-label={t('Shared gallery')} className="grid grid-cols-4 gap-1">
            {tabs.map(tab => <Tabs.Trigger key={tab.value} value={tab.value}
              className="min-h-11 min-w-0 rounded-t-md border-b-2 border-transparent px-1 text-sm font-semibold text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring data-[state=active]:border-primary data-[state=active]:text-foreground">
              {tab.label}
            </Tabs.Trigger>)}
          </Tabs.List>
        </DialogHeader>
        {tabs.map(tab => <Tabs.Content key={tab.value} value={tab.value} className="min-h-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[state=active]:flex data-[state=active]:flex-col">
          <DialogBody className="p-3 sm:p-4">
            {items[tab.value].length
              ? <GalleryItems items={items[tab.value]} messages={conversation.messages} tab={tab.value} previews={previews} onSelect={select} />
              : <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{tab.empty}</p>}
          </DialogBody>
        </Tabs.Content>)}
      </Tabs.Root>
    </DialogContent>
  </Dialog>;
}
