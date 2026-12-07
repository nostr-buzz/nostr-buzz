import type { NostrEvent } from '@nostrify/nostrify';
import { Eye, Hash, ImagePlus, Loader2, Pencil, Smile, X } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { LoginArea } from '@/components/auth/LoginArea';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { MessageText } from '@/components/chat/MessageText';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useComposerEmoji } from '@/hooks/useComposerEmoji';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useSocialActions } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { LocalMediaPreview } from '@/components/media/LocalMediaPreview';
import { MAX_MEDIA_BYTES, safeMediaType } from '@/lib/media/blobs';
import { prepareUpload } from '@/lib/media/compress';
import { formatDim, measureMediaFile, rememberMediaSize } from '@/lib/media/dimensions';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

import { t } from '@/lib/i18n';
const MAX_ATTACHMENTS = 4;
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;
const toolClass = 'size-10 rounded-full text-amber-700 hover:bg-amber-500/10 dark:text-amber-400';

interface Attachment {
  id: string;
  file: File;
  /** NIP-94 tags from the Blossom upload, turned into an imeta tag (NIP-92). */
  uploaded?: { url: string; tags: string[][] };
}

interface PostComposerProps {
  initialText?: string;
  replyTo?: NostrEvent;
  quote?: NostrEvent;
  onDone?: () => void;
  /** Told whether there is unsent text or media, so a dialog can ask before throwing it away. */
  onDirty?: (dirty: boolean) => void;
  autoFocus?: boolean;
  inDialog?: boolean;
  className?: string;
}

/** Write a post, a reply or a quote, with up to four photos or videos. */
export function PostComposer({ initialText = '', replyTo, quote, onDone, onDirty, autoFocus, inDialog, className }: PostComposerProps) {
  const { user } = useCurrentUser();
  const actions = useSocialActions();
  const emoji = useComposerEmoji();
  const upload = useUploadFile();
  const { toast } = useToast();
  const [text, setText] = useState(initialText);
  const characterCount = useMemo(() => {
    if (!graphemes) return Array.from(text).length;
    return Array.from(graphemes.segment(text), (part) => part.segment).length;
  }, [text]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [uploading, setUploading] = useState(false);
  const uploadLock = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const dirty = (text.trim().length > 0 && text !== initialText) || attachments.length > 0;
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);

  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 320)}px`;
  }, [text, preview]);

  if (!user) {
    return (
      <div className={cn('flex items-center justify-between gap-4 border-b px-4 py-4', className)}>
        <p className="text-sm text-muted-foreground">{t('Join to post, reply and like.')}</p>
        <LoginArea className="max-w-40" />
      </div>
    );
  }

  const uploads = attachments.flatMap(item => item.uploaded ? [item.uploaded] : []);
  const hasContent = text.trim().length > 0 || attachments.length > 0;
  const canPost = hasContent && uploads.length === attachments.length && !busy && !uploading;

  const insertText = (value: string, hashtag = false) => {
    const element = textareaRef.current;
    if (!element || busy) return;
    const { selectionStart: start, selectionEnd: end } = element;
    const prefix = hashtag && start > 0 && !/\s/.test(text[start - 1]) ? ' ' : '';
    const inserted = prefix + value + (hashtag ? text.slice(start, end) : '');
    setText(text.slice(0, start) + inserted + text.slice(end));
    requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(start + inserted.length, start + inserted.length);
    });
  };

  const addFiles = async (files: File[]) => {
    if (busy || uploadLock.current || !files.length) return;
    const media = files.filter(file => file.type.startsWith('image/') || safeMediaType(file.type, 'video') !== 'application/octet-stream');
    const available = MAX_ATTACHMENTS - attachments.length;
    if (media.length < files.length) toast({ title: t('Choose a photo or a supported video file') });
    const withinLimit = media.filter(file => file.size <= MAX_MEDIA_BYTES[file.type.startsWith('image/') ? 'image' : 'video']);
    if (withinLimit.length < media.length) {
      toast({ title: t('Attachment too large'), description: t('Choose photos up to 30 MB and videos up to 250 MB.') });
    }
    if (withinLimit.length > available) toast({ title: t('You can attach up to four photos or videos') });
    const batch = withinLimit.slice(0, available).map(file => ({ id: crypto.randomUUID(), file }));
    if (!batch.length) return;
    uploadLock.current = true;
    setUploading(true);
    setAttachments(current => [...current, ...batch]);
    try {
      for (const { id, file } of batch) {
        try {
          // Photos go out scaled and without camera metadata (location), measured as sent.
          const ready = await prepareUpload(file);
          const [tags, size] = await Promise.all([upload.mutateAsync(ready), measureMediaFile(ready)]);
          const url = sanitizeUrl(tags.find(([name]) => name === 'url')?.[1]);
          if (!url) throw new Error(t('The upload server returned an invalid media link.'));
          // Keep the content URL and imeta URL identical, including for extensionless uploads.
          // The size lets every reader reserve the photo's box before it loads.
          const metadata = [['url', url], ['m', ready.type], ...tags.filter(([name]) => name !== 'url' && name !== 'm')];
          if (size && !metadata.some(([name]) => name === 'dim')) metadata.push(['dim', formatDim(size)]);
          if (size) rememberMediaSize(url, size);
          setAttachments(current => current.some(item => item.uploaded?.url === url)
            ? current.filter(item => item.id !== id)
            : current.map(item => item.id === id ? { ...item, uploaded: { url, tags: metadata } } : item));
        } catch (error) {
          setAttachments(current => current.filter(item => item.id !== id));
          toast({ title: t('Upload failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
        }
      }
    } finally {
      uploadLock.current = false;
      setUploading(false);
    }
  };

  const submit = async () => {
    if (!canPost || uploadLock.current) return;
    setBusy(true);
    const content = [text.trim(), ...uploads.map(item => item.url)].filter(Boolean).join('\n');
    const imeta = uploads.map(item => ['imeta', ...item.tags.filter(([, value]) => value).map(([name, value]) => `${name} ${value}`)]);
    const tags = [...imeta, ...emoji.tags(text)];
    try {
      if (quote) await actions.quote(quote, content, nip19.neventEncode({ id: quote.id, author: quote.pubkey, kind: quote.kind }), tags);
      else if (replyTo) await actions.reply(replyTo, content, tags);
      else await actions.post(content, tags);
      setPreview(false);
      setText('');
      emoji.clear();
      setAttachments([]);
      toast({ title: replyTo ? t('Replied') : t('Posted') });
      onDone?.();
    } catch (error) {
      toast({ title: t('Could not post'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!event.nativeEvent.isComposing && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    }
  };

  const Body = inDialog ? DialogBody : 'div';
  const Footer = inDialog ? DialogFooter : 'div';

  return (
    <div
      className={cn('flex min-w-0 flex-col', inDialog ? 'min-h-0 flex-auto' : 'px-4 py-3', className)}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        void addFiles([...event.dataTransfer.files]);
      }}
    >
      <Body>
        {inDialog && replyTo && (
          <div className="flex gap-3 px-4 pt-3">
            <UserAvatar pubkey={replyTo.pubkey} className="size-10 shrink-0" />
            <div className="min-w-0">
              <AuthorName pubkey={replyTo.pubkey} className="font-bold" />
              <MessageText content={replyTo.content} emojiTags={replyTo.tags} previews={false} className="line-clamp-4 text-[15px] text-muted-foreground" />
            </div>
          </div>
        )}
        <div className={cn('flex gap-3', inDialog && 'px-4 py-3')}>
          <UserAvatar pubkey={user.pubkey} className="size-10 shrink-0" />
          <div className="min-w-0 flex-1">
            {preview && text.trim() && (
              <section aria-label={t('Post preview')} className="min-h-16 py-2 text-lg leading-7">
                <MessageText content={text.trim()} emojiTags={emoji.tags(text)} hashtags />
              </section>
            )}
            <textarea
              hidden={preview}
              disabled={busy}
              ref={textareaRef}
              // The composer opens because the user chose to write.
              autoFocus={autoFocus}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={onKeyDown}
              onPaste={(event) => {
                const files = [...event.clipboardData.files];
                if (files.length > 0) {
                  event.preventDefault();
                  void addFiles(files);
                }
              }}
              rows={2}
              dir="auto"
              placeholder={replyTo ? t('Post your reply') : quote ? t('Add a comment') : t('What is happening?')}
              aria-label={replyTo ? t('Reply') : t('Post')}
              className="w-full resize-none bg-transparent px-3 py-2 text-lg leading-7 rounded-md outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />

            {attachments.length > 0 && (
              <div className="media-gallery mt-2">
                {attachments.map(({ id, file, uploaded }) => (
                  <figure key={id} className="flex min-w-0 flex-col overflow-hidden rounded-xl border bg-muted/50">
                    <div className="grid flex-1 place-items-center">
                      <LocalMediaPreview file={file} uploadedUrl={uploaded?.url} />
                    </div>
                    <figcaption className="flex min-w-0 items-center gap-2 bg-card ps-3 pe-1 text-xs text-muted-foreground">
                      {!uploaded && <Loader2 role="status" aria-label={t('Uploading')} className="size-4 shrink-0 motion-safe:animate-spin" />}
                      <span dir="auto" className="min-w-0 flex-1 truncate">{file.name}</span>
                      <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full"
                        disabled={busy} aria-label={file.type.startsWith('video/') ? t('Remove video') : t('Remove photo')}
                        onClick={() => setAttachments(current => current.filter(item => item.id !== id))}>
                        <X className="size-4" />
                      </Button>
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}

            {quote && (
              <div className="mt-2 rounded-xl border px-3 py-2 text-sm">
                <AuthorName pubkey={quote.pubkey} className="font-bold" />
                <MessageText content={quote.content} emojiTags={quote.tags} previews={false} className="mt-0.5 line-clamp-3 text-muted-foreground" />
              </div>
            )}
          </div>
        </div>
      </Body>

      <Footer className={cn('flex flex-row flex-wrap items-center justify-start gap-1 border-t pt-2 sm:justify-start', inDialog ? 'px-4 pb-3' : 'ms-[3.25rem] mt-2')}>
        <Button
          variant="ghost"
          size="icon"
          className={toolClass}
          title={t('Add photos or videos')}
          aria-label={t('Add photos or videos')}
          disabled={attachments.length >= MAX_ATTACHMENTS || uploading || busy}
          onClick={() => fileRef.current?.click()}
        >
          {uploading ? <Loader2 className="animate-spin" /> : <ImagePlus className="size-5" />}
        </Button>
        <EmojiPicker onSelect={(token, definition) => { emoji.remember(definition); insertText(token); }}>
          <Button type="button" variant="ghost" size="icon" className={toolClass} aria-label={t('Insert emoji')} title={t('Insert emoji')} disabled={busy || preview}>
            <Smile />
          </Button>
        </EmojiPicker>
        <Button
          variant="ghost"
          size="icon"
          className={toolClass}
          aria-label={t('Insert hashtag')}
          title={t('Insert hashtag')}
          disabled={busy || preview}
          onClick={() => insertText('#', true)}
        >
          <Hash />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={toolClass}
          aria-label={preview ? t('Edit text') : t('Preview post')}
          title={preview ? t('Edit text') : t('Preview post')}
          disabled={busy || (!preview && !hasContent)}
          onClick={() => {
            setPreview(!preview);
            if (preview) requestAnimationFrame(() => textareaRef.current?.focus());
          }}
        >
          {preview ? <Pencil /> : <Eye />}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*,video/*"
          multiple
          className="hidden"
          tabIndex={-1}
          onChange={(event) => {
            void addFiles([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <div className="ms-auto flex items-center gap-2">
          {text && (
            <span className="text-xs tabular-nums text-muted-foreground" title={t('Character count')}>
              {characterCount}<span className="sr-only">{t(' characters')}</span>
            </span>
          )}
          <Button className="rounded-full px-5 font-bold" disabled={!canPost} onClick={() => void submit()}>
            {busy && <Loader2 className="animate-spin" />}
            {replyTo ? t('Reply') : t('Post')}
          </Button>
        </div>
      </Footer>
    </div>
  );
}

/** The composer in a dialog: new post (mobile button), reply or quote. Closing with a draft asks first. */
export function ComposeDialog({
  open,
  onOpenChange,
  initialText,
  replyTo,
  quote,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialText?: string;
  replyTo?: NostrEvent;
  quote?: NostrEvent;
}) {
  const dirty = useRef(false);
  const [asking, setAsking] = useState(false);
  const onDirty = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  const close = () => {
    dirty.current = false;
    setAsking(false);
    onOpenChange(false);
  };
  return (
    <>
      <Dialog open={open} onOpenChange={(next) => {
        if (!next && dirty.current) setAsking(true);
        else onOpenChange(next);
      }}>
        <DialogContent flush className="max-h-[90dvh] gap-0 sm:max-w-xl" onClick={(event) => event.stopPropagation()}>
          <DialogHeader className="px-4 pt-4">
            <DialogTitle>{replyTo ? t('Reply') : quote ? t('Quote') : t('New post')}</DialogTitle>
            <DialogDescription className="sr-only">{t('Write and publish to Nostr.')}</DialogDescription>
          </DialogHeader>
          <PostComposer inDialog initialText={initialText} replyTo={replyTo} quote={quote} onDirty={onDirty} onDone={close} autoFocus />
        </DialogContent>
      </Dialog>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent onClick={(event) => event.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Discard this draft?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Keep editing')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={close}>{t('Discard')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
