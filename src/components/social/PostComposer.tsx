import type { NostrEvent } from '@nostrify/nostrify';
import { Eye, Hash, ImagePlus, Loader2, Pencil, Smile, X } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { LoginArea } from '@/components/auth/LoginArea';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { MessageText } from '@/components/chat/MessageText';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useComposerEmoji } from '@/hooks/useComposerEmoji';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useSocialActions } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { BlobImage } from '@/components/media/BlobMedia';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

const MAX_IMAGES = 4;
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;
const toolClass = 'size-10 rounded-full text-amber-700 hover:bg-amber-500/10 dark:text-amber-400';

interface Upload {
  url: string;
  /** NIP-94 tags from the Blossom upload, turned into an imeta tag (NIP-92). */
  tags: string[][];
}

interface PostComposerProps {
  replyTo?: NostrEvent;
  quote?: NostrEvent;
  onDone?: () => void;
  autoFocus?: boolean;
  inDialog?: boolean;
  className?: string;
}

/** Write a post, a reply or a quote, with up to four photos. */
export function PostComposer({ replyTo, quote, onDone, autoFocus, inDialog, className }: PostComposerProps) {
  const { user } = useCurrentUser();
  const actions = useSocialActions();
  const emoji = useComposerEmoji();
  const upload = useUploadFile();
  const { toast } = useToast();
  const [text, setText] = useState('');
  const characterCount = useMemo(() => {
    if (!graphemes) return Array.from(text).length;
    return Array.from(graphemes.segment(text), (part) => part.segment).length;
  }, [text]);
  const [images, setImages] = useState<Upload[]>([]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [uploading, setUploading] = useState(false);
  const uploadLock = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 320)}px`;
  }, [text, preview]);

  if (!user) {
    return (
      <div className={cn('flex items-center justify-between gap-4 border-b px-4 py-4', className)}>
        <p className="text-sm text-muted-foreground">Join to post, reply and like.</p>
        <LoginArea className="max-w-40" />
      </div>
    );
  }

  const canPost = (text.trim().length > 0 || images.length > 0) && !busy && !uploading;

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

  const addImages = async (files: File[]) => {
    if (busy || uploadLock.current || !files.length) return;
    const photos = files.filter((file) => file.type.startsWith('image/'));
    const available = MAX_IMAGES - images.length;
    if (photos.length < files.length) toast({ title: 'Only image files can be attached' });
    if (photos.length > available) toast({ title: 'You can attach up to four photos' });
    uploadLock.current = true;
    setUploading(true);
    try {
      for (const file of photos.slice(0, available)) {
        try {
          const tags = await upload.mutateAsync(file);
          const url = tags.find(([name]) => name === 'url')?.[1];
          if (!url || !sanitizeUrl(url)) throw new Error('The upload server returned an invalid photo link.');
          setImages((current) => current.some((image) => image.url === url) ? current : [...current, { url, tags }]);
        } catch (error) {
          toast({ title: 'Upload failed', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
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
    const content = [text.trim(), ...images.map((image) => image.url)].filter(Boolean).join('\n');
    const imeta = images.map((image) => ['imeta', ...image.tags.filter(([, value]) => value).map(([name, value]) => `${name} ${value}`)]);
    const tags = [...imeta, ...emoji.tags(text)];
    try {
      if (quote) await actions.quote(quote, content, nip19.neventEncode({ id: quote.id, author: quote.pubkey, kind: quote.kind }), tags);
      else if (replyTo) await actions.reply(replyTo, content, tags);
      else await actions.post(content, tags);
      setPreview(false);
      setText('');
      emoji.clear();
      setImages([]);
      toast({ title: replyTo ? 'Replied' : 'Posted' });
      onDone?.();
    } catch (error) {
      toast({ title: 'Could not post', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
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
        void addImages([...event.dataTransfer.files]);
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
            {preview && (
              <section aria-label="Post preview" className="min-h-16 py-2 text-lg leading-7">
                <MessageText content={text.trim()} emojiTags={emoji.tags(text)} hashtags previews={false} />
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
                  void addImages(files);
                }
              }}
              rows={2}
              dir="auto"
              placeholder={replyTo ? 'Post your reply' : quote ? 'Add a comment' : "What's happening?"}
              aria-label={replyTo ? 'Reply' : 'Post'}
              className="w-full resize-none bg-transparent px-3 py-2 text-lg leading-7 rounded-md outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />

            {images.length > 0 && (
              <div className={cn('mt-2 grid gap-2', images.length > 1 && 'grid-cols-2')}>
                {images.map((image) => (
                  <div key={image.url} className="relative overflow-hidden rounded-xl border">
                    <BlobImage src={image.url} lazy={false} className="max-h-64 w-full" imgClassName="max-h-64 w-full object-cover" />
                    <button
                      type="button"
                      disabled={busy}
                      aria-label="Remove photo"
                      onClick={() => setImages((current) => current.filter((item) => item.url !== image.url))}
                      className="absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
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
          title="Add photos"
          aria-label="Add photos"
          disabled={images.length >= MAX_IMAGES || uploading || busy}
          onClick={() => fileRef.current?.click()}
        >
          {uploading ? <Loader2 className="animate-spin" /> : <ImagePlus className="size-5" />}
        </Button>
        <EmojiPicker onSelect={(token, definition) => { emoji.remember(definition); insertText(token); }}>
          <Button type="button" variant="ghost" size="icon" className={toolClass} aria-label="Insert emoji" title="Insert emoji" disabled={busy || preview}>
            <Smile />
          </Button>
        </EmojiPicker>
        <Button
          variant="ghost"
          size="icon"
          className={toolClass}
          aria-label="Insert hashtag"
          title="Insert hashtag"
          disabled={busy || preview}
          onClick={() => insertText('#', true)}
        >
          <Hash />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={toolClass}
          aria-label={preview ? 'Edit text' : 'Preview post'}
          title={preview ? 'Edit text' : 'Preview post'}
          disabled={busy || (!preview && !text.trim())}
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
          accept="image/*"
          multiple
          className="hidden"
          tabIndex={-1}
          onChange={(event) => {
            void addImages([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <div className="ms-auto flex items-center gap-2">
          {text && (
            <span className="text-xs tabular-nums text-muted-foreground" title="Character count">
              {characterCount}<span className="sr-only"> characters</span>
            </span>
          )}
          <Button className="rounded-full px-5 font-bold" disabled={!canPost} onClick={() => void submit()}>
            {busy && <Loader2 className="animate-spin" />}
            {replyTo ? 'Reply' : 'Post'}
          </Button>
        </div>
      </Footer>
    </div>
  );
}

/** The composer in a dialog: new post (mobile button), reply or quote. */
export function ComposeDialog({
  open,
  onOpenChange,
  replyTo,
  quote,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  replyTo?: NostrEvent;
  quote?: NostrEvent;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent flush className="max-h-[90dvh] gap-0 sm:max-w-xl" onClick={(event) => event.stopPropagation()}>
        <DialogHeader className="px-4 pt-4">
          <DialogTitle>{replyTo ? 'Reply' : quote ? 'Quote' : 'New post'}</DialogTitle>
          <DialogDescription className="sr-only">Write and publish to Nostr.</DialogDescription>
        </DialogHeader>
        <PostComposer inDialog replyTo={replyTo} quote={quote} onDone={() => onOpenChange(false)} autoFocus />
      </DialogContent>
    </Dialog>
  );
}
