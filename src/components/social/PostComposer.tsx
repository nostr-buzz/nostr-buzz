import { ScrollArea } from '@/components/ui/scroll-area';
import type { NostrEvent } from '@nostrify/nostrify';
import { CalendarClock, Check, CirclePlus, Cpu, Eye, FileText, Hash, Heading, ImagePlus, ListChecks, Loader2, Lock, type LucideIcon, Mic, Paperclip, Pencil, RotateCcw, ShieldCheck, Smile, Sparkles, Split, Target, Trash2, X } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, type RefObject, Suspense, useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { LoginArea } from '@/components/auth/LoginArea';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { MessageText } from '@/components/chat/MessageText';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { ToastAction } from '@/components/ui/toast';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useComposerEmoji } from '@/hooks/useComposerEmoji';
import type { ContactProfile } from '@/hooks/useContactProfiles';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDiscoveryRelays } from '@/hooks/useDMRelays';
import { useSlashCommands } from '@/hooks/useSlashCommands';
import { decodePostMentions, encodePostMentions, mentionLabel, useMentionSuggestions } from '@/hooks/useMentionSuggestions';
import { useSocialActions } from '@/hooks/useSocial';
import { useDeliverSubscriberPost, useSubscribers, useTiers } from '@/hooks/useSubscriptions';
import { isHeic, isPhoto } from '@/lib/media/heic';
import type { ExternalSubject } from '@/lib/social/about';
import { COMMENT, contentTags, NOTE, postRoute } from '@/lib/social/notes';
import { isActive, OWN_TIER_D } from '@/lib/social/subscriptions';
import { nowSeconds } from '@/lib/dm/nip17';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { useVoiceRecorder, type VoiceInfo, voiceRecordingSupported } from '@/hooks/useVoiceRecorder';
import { VoiceRecordingBar, VoiceReviewBar } from '@/components/media/VoiceBars';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { LocalMediaPreview } from '@/components/media/LocalMediaPreview';
import { BlobImage, BlobVideo } from '@/components/media/BlobMedia';
import { useAi } from '@/hooks/useAi';
import { useDictation } from '@/hooks/useDictation';
import { DictationButton } from '@/components/dictation/DictationButton';
import { insertSpoken } from '@/lib/dictation/text';
import { AltTextDialog } from '@/components/social/AltTextDialog';
import { tagOf } from '@/lib/social/library';
import { CommandList, MentionList } from '@/components/social/MentionList';
import { ScheduleDialog } from '@/components/ScheduleDialog';
import { DraftsDialog, ScheduleChip } from '@/components/social/PostDrafts';
import { GoalEditor } from '@/components/social/Goal';
import { PollEditor } from '@/components/social/Poll';
import { ZapSplitChip, ZapSplitEditor } from '@/components/social/ZapSplitEditor';
import { type GoalDraft, MAX_NEW_GOAL_SATS, NEW_GOAL } from '@/lib/social/goals';
import { MIN_POLL_OPTIONS, NEW_POLL, newPollTags, type PollDraft } from '@/lib/social/polls';
import { type SplitDraft, zapSplitTags } from '@/lib/social/zapSplits';
import { type Community, postCommunity } from '@/lib/social/communities';
import { MAX_VOICE_NOTE_SECONDS, THREAD } from '@/lib/social/postKinds';
import { readCustomEmoji } from '@/lib/customEmoji';
import {
  type DraftMedia,
  formatPostTime,
  loadAutosave,
  loadReplyAutosave,
  type PostDraft,
  putDraft,
  putScheduled,
  removeDraft,
  saveAutosave,
  saveReplyAutosave,
  usePostDrafts,
  useScheduledPosts,
} from '@/lib/social/postQueue';
import { altTextOf, withAltText } from '@/lib/media/altText';
import { MAX_MEDIA_BYTES, safeMediaType } from '@/lib/media/blobs';
import { editableMedia, prepareUpload } from '@/lib/media/compress';
import { makeBlurhash } from '@/lib/media/blurhash';
import { readVideoFacts } from '@/lib/media/poster';
import { formatDim, measureMediaFile, rememberMediaSize } from '@/lib/media/dimensions';
import { publicName, formatBytes } from '@/lib/format';
import { activeMentionQuery, type Mention } from '@/lib/mentions';
import { askForWork } from '@/lib/proofOfWork';
import { sanitizeUrl } from '@/lib/sanitize';
import { cn } from '@/lib/utils';

import type { Gif } from '@/lib/gifs';
import { locale, t, tf } from '@/lib/i18n';
import { lazy } from '@/lib/lazy';

const MediaEditor = lazy(() => import('@/components/media/MediaEditor').then((module) => ({ default: module.MediaEditor })));
const MAX_ATTACHMENTS = 4;
/**
 * Where the counter ring is full, as on X. Nostr has no limit of its own, so this is only a
 * nudge towards short posts: a longer one still goes out.
 */
const SOFT_CHARACTER_LIMIT = 280;
/** The ring warns, and counts down, for this many last characters. */
const CHARACTER_WARNING = 20;
const RING_RADIUS = 8;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** X's counter: a ring that fills towards the soft limit, amber near it and red past it. */
function CharacterRing({ count }: { count: number }) {
  const left = SOFT_CHARACTER_LIMIT - count;
  const over = left < 0;
  const near = left <= CHARACTER_WARNING;
  const number = new Intl.NumberFormat(locale()).format(left);
  return (
    <span
      role="progressbar"
      aria-label={t('Character count')}
      aria-valuemin={0}
      aria-valuemax={SOFT_CHARACTER_LIMIT}
      aria-valuenow={Math.min(count, SOFT_CHARACTER_LIMIT)}
      aria-valuetext={over ? tf('{n} over', { n: new Intl.NumberFormat(locale()).format(-left) }) : near ? tf('{n} left', { n: number }) : `${count} / ${SOFT_CHARACTER_LIMIT}`}
      title={t('Character count')}
      className={cn('flex items-center gap-1.5 text-xs font-medium tabular-nums',
        over ? 'text-red-600 dark:text-red-400' : near ? 'text-amber-700 dark:text-amber-400' : 'text-sky-600 dark:text-sky-400')}
    >
      {near && <span aria-hidden="true" dir="ltr">{number}</span>}
      <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5 -rotate-90">
        <circle cx="10" cy="10" r={RING_RADIUS} fill="none" strokeWidth="2" className="stroke-muted-foreground/25" />
        <circle cx="10" cy="10" r={RING_RADIUS} fill="none" strokeWidth="2" strokeLinecap="round" stroke="currentColor"
          strokeDasharray={RING_LENGTH} strokeDashoffset={RING_LENGTH * (1 - Math.min(1, count / SOFT_CHARACTER_LIMIT))}
          className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-150" />
      </svg>
    </span>
  );
}
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;
const toolClass = 'size-10 rounded-full text-amber-700 hover:bg-amber-500/10 dark:text-amber-400';

/** One labelled choice in the composer's More menu; a tick marks one that is on. */
function ToolItem({ icon: Icon, label, on, count, disabled, onSelect }: {
  icon: LucideIcon;
  label: string;
  on?: boolean;
  count?: number;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem disabled={disabled} onSelect={onSelect} className="min-h-11 cursor-pointer gap-3 rounded-xl px-3 font-medium">
      <Icon aria-hidden="true" className="size-5 text-amber-700 dark:text-amber-400" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {on && <Check aria-hidden="true" className="size-4 text-amber-700 dark:text-amber-400" />}
      {count !== undefined && (
        <span aria-hidden="true" className="grid min-w-5 place-items-center rounded-full bg-primary px-1.5 text-xs leading-5 font-bold text-primary-foreground tabular-nums">
          {count > 9 ? '9+' : new Intl.NumberFormat(locale()).format(count)}
        </span>
      )}
    </DropdownMenuItem>
  );
}

const DictationBar = lazy(() => import('@/components/dictation/DictationBar').then((module) => ({ default: module.DictationBar })));
const WriteDialog = lazy(() => import('@/components/assistant/WriteDialog').then((module) => ({ default: module.WriteDialog })));

interface Attachment {
  id: string;
  /** Missing for media restored from a draft: that is uploaded already. */
  file?: File;
  name: string;
  type: string;
  /** NIP-94 tags from the Blossom upload, turned into an imeta tag (NIP-92). A description is its `alt`. */
  uploaded?: { url: string; tags: string[][] };
  /** How far a video's compression is, from 0 to 1. */
  progress?: number;
}

const fromDraft = (media: readonly DraftMedia[]): Attachment[] =>
  media.map(item => ({ id: crypto.randomUUID(), name: item.name, type: item.type, uploaded: { url: item.url, tags: item.tags } }));

interface PostComposerProps {
  initialText?: string;
  /** Photos or videos attached as the composer opens, as if chosen (a picture made in the app). */
  initialFiles?: readonly File[];
  replyTo?: NostrEvent;
  quote?: NostrEvent;
  onDone?: () => void;
  /** Told whether there is unsent text or media, so a dialog can ask before throwing it away. */
  onDirty?: (dirty: boolean) => void;
  autoFocus?: boolean;
  inDialog?: boolean;
  className?: string;
  /** Set by the composer: reads what is written, so a dialog can save it as a draft. */
  draftRef?: RefObject<(() => PostDraft) | null>;
  /** Post in this community (NIP-72) instead of the home timeline. */
  community?: Community;
  /** Write on this person's wall instead. */
  wall?: { pubkey: string; name: string };
  /** Comment on something outside Nostr (NIP-73) instead: a book, an article, a film. */
  about?: ExternalSubject;
}

/** Write a post, a reply or a quote, with up to four photos or videos. */
export function PostComposer({ initialText = '', initialFiles, replyTo, quote, onDone, onDirty, autoFocus, inDialog, className, draftRef, community, wall, about }: PostComposerProps) {
  const { user } = useCurrentUser();
  const owner = user?.pubkey;
  // New posts can be saved and scheduled. The home composer also keeps what is typed.
  const allowDrafts = !replyTo && !quote && !community && !wall && !about;
  const autosaveOwner = allowDrafts && !inDialog && !initialText ? owner : undefined;
  // A reply or quote keeps what is typed too, per post, so closing the window by mistake loses nothing.
  const replySlot = owner && !initialText && !community ? (replyTo ? `r:${replyTo.id}` : quote ? `q:${quote.id}` : undefined) : undefined;
  const [restored] = useState(() => autosaveOwner ? loadAutosave(autosaveOwner) : owner && replySlot ? loadReplyAutosave(owner, replySlot) : undefined);
  /** Set once the reply is sent, so leaving does not save it again. */
  const replySent = useRef(false);
  const actions = useSocialActions();
  const navigate = useNavigate();
  const emoji = useComposerEmoji(restored ? readCustomEmoji(restored.emojis) : undefined);
  const upload = useUploadFile();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  // People are shown as "@Name" while writing; the `nostr:npub…` reference goes in when it is sent or saved.
  const [initial] = useState(() => decodePostMentions(restored?.text ?? initialText, queryClient));
  const [text, setText] = useState(initial.text);
  const ai = useAi();
  const [writing, setWriting] = useState(false);
  const [mentions, setMentions] = useState<Mention[]>(initial.mentions);
  /** The `@query` being typed before the caret; unset while no one is being looked for. */
  const [mentionAt, setMentionAt] = useState<{ start: number; query: string }>();
  const [mentionIndex, setMentionIndex] = useState(0);
  const mentionListId = useId();
  const suggestions = useMentionSuggestions(mentionAt?.query || undefined);
  /** A thread's title (NIP-7D); unset makes a plain post. */
  const [title, setTitle] = useState<string | null>(restored?.title ?? null);
  const commandKind = replyTo ? (replyTo.kind === NOTE ? NOTE : COMMENT) : title !== null ? THREAD : NOTE;
  const slash = useSlashCommands(text, commandKind);
  /** The start of a command that was closed with Escape or left. */
  const [closedSlash, setClosedSlash] = useState<string>();
  const commands = closedSlash === text ? [] : slash.matches;
  const choices = commands.length || suggestions.length;
  const activeSuggestion = Math.min(mentionIndex, Math.max(0, choices - 1));
  const characterCount = useMemo(() => {
    if (!graphemes) return Array.from(text).length;
    return Array.from(graphemes.segment(text), (part) => part.segment).length;
  }, [text]);
  const [attachments, setAttachments] = useState<Attachment[]>(() => restored ? fromDraft(restored.media) : []);
  /** The photo being described. */
  const [describing, setDescribing] = useState<string>();
  /** The draft being finished, so saving it again replaces it. */
  const [draftId, setDraftId] = useState(restored?.id);
  /** When to post, in milliseconds; unset posts now. */
  const [scheduleAt, setScheduleAt] = useState<number>();
  const [scheduling, setScheduling] = useState(false);
  /** A poll being added to a new post. Polls go out at once, without photos. */
  const [poll, setPoll] = useState<PollDraft | null>(null);
  /** A zap goal (NIP-75) being made of a new post: the text says what it is for, a photo is its picture. */
  const [goal, setGoal] = useState<GoalDraft | null>(null);
  /** People who share this post's zaps (NIP-57 zap splits); unset sends them all to the author. */
  const [splits, setSplits] = useState<SplitDraft | null>(null);
  const [splitting, setSplitting] = useState(false);
  // Where the people in a split can be found: a relay that holds profiles.
  const splitRelay = useDiscoveryRelays()[0] ?? '';
  /** A file being shared (NIP-94), with its tags once it is uploaded. */
  const [shared, setShared] = useState<{ name: string; size: number; tags?: string[][] } | null>(null);
  /** NIP-70: relays take the post only from its author. */
  const [guarded, setGuarded] = useState(false);
  /** NIP-13: spends computing time on the post, which some relays ask for. */
  const [worked, setWorked] = useState(false);
  /** A voice note on its way out, kept to try again if it does not get there. */
  const [voiceNote, setVoiceNote] = useState<{ file: File; info: VoiceInfo }>();
  const [canRecord] = useState(voiceRecordingSupported);
  const voice = useVoiceRecorder((file, info) => void sendVoice({ file, info }), MAX_VOICE_NOTE_SECONDS);
  const speaking = voice.phase !== 'idle' || voiceNote !== undefined;
  const sharedRef = useRef<HTMLInputElement>(null);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const savedCount = usePostDrafts(allowDrafts ? owner : undefined).length + useScheduledPosts(allowDrafts ? owner : undefined).length;
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [uploading, setUploading] = useState(false);
  /** Only the account's paying subscribers get this post, each their own encrypted copy. */
  const [exclusive, setExclusive] = useState(false);
  const { tiers } = useTiers(allowDrafts ? owner : undefined);
  const subscribers = useSubscribers(exclusive);
  const deliverExclusive = useDeliverSubscriberPost();
  const uploadLock = useRef(false);
  /** Stops a video's compression when it is removed before it is ready. */
  const preparing = useRef(new Map<string, AbortController>());
  const { settings: chatSettings } = useChatSettings();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Speaking instead of typing: each sentence goes in where the caret is.
  const dictation = useDictation((words) => insertSpoken(textareaRef.current, words, setText));
  const [editingMedia, setEditingMedia] = useState<{ id: string; file: File }>();
  // On a page the composer is one quiet line until it is used: its tools show with focus.
  const [focused, setFocused] = useState(!!autoFocus);
  const pressedInside = useRef(false);
  /** When the composer was last pressed, to tell a press on its tools from focus moving away. */
  const pressedAt = useRef(-Infinity);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Set when a menu choice puts the cursor back in the text, so the menu does not take focus. */
  const keepFocus = useRef(false);
  // A press anywhere else puts the tools away. Menus and dialogs are portals: React hands
  // their presses to the composer first, so they count as inside.
  useEffect(() => {
    if (inDialog) return;
    const onPress = () => {
      if (!pressedInside.current) setFocused(false);
      pressedInside.current = false;
    };
    document.addEventListener('pointerdown', onPress);
    return () => {
      document.removeEventListener('pointerdown', onPress);
      clearTimeout(leaving.current);
    };
  }, [inDialog]);

  const dirty = (text.trim().length > 0 && text !== (restored ? initialText : initial.text)) || attachments.length > 0 || poll !== null || goal !== null
    || !!title?.trim() || shared !== null || speaking;
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);

  const snapshot = (): PostDraft => ({
    id: draftId ?? crypto.randomUUID(),
    text: encodePostMentions(text, mentions),
    ...(title?.trim() ? { title } : {}),
    media: attachments.flatMap(item => item.uploaded ? [{ url: item.uploaded.url, tags: item.uploaded.tags, name: item.name, type: item.type }] : []),
    emojis: emoji.tags(text),
    savedAt: Date.now(),
  });
  const latest = useRef(snapshot);
  useEffect(() => {
    latest.current = snapshot;
    if (draftRef) draftRef.current = snapshot;
  });

  // The home composer keeps what is typed across pages and reloads.
  useEffect(() => {
    if (!autosaveOwner) return;
    const timer = setTimeout(() => saveAutosave(autosaveOwner, latest.current()), 400);
    return () => clearTimeout(timer);
  }, [autosaveOwner, text, title, mentions, attachments, draftId]);
  useEffect(() => () => {
    if (autosaveOwner) saveAutosave(autosaveOwner, latest.current());
  }, [autosaveOwner]);
  useEffect(() => {
    if (!owner || !replySlot) return;
    // After sending, the same composer may stay open: a new reply typed there is kept again.
    if (replySent.current) {
      if (!text.trim() && attachments.length === 0) return;
      replySent.current = false;
    }
    const timer = setTimeout(() => saveReplyAutosave(owner, replySlot, latest.current()), 400);
    return () => clearTimeout(timer);
  }, [owner, replySlot, text, mentions, attachments]);
  useEffect(() => () => {
    if (owner && replySlot && !replySent.current) saveReplyAutosave(owner, replySlot, latest.current());
  }, [owner, replySlot]);

  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 320)}px`;
  }, [text, preview, focused]);

  /** `instead`: the attachment that these files take the place of, after an edit. */
  const addFiles = async (files: File[], instead?: { id: string }) => {
    if (busy || uploadLock.current || !files.length) return;
    const media = files.filter(file => isPhoto(file) || safeMediaType(file.type, 'video') !== 'application/octet-stream');
    const available = MAX_ATTACHMENTS - attachments.length + (instead ? 1 : 0);
    if (media.length < files.length) toast({ title: t('Choose a photo or a supported video file') });
    const withinLimit = media.filter(file => file.size <= MAX_MEDIA_BYTES[isPhoto(file) ? 'image' : 'video']);
    if (withinLimit.length < media.length) {
      toast({ title: t('Attachment too large'), description: t('Choose photos up to 30 MB and videos up to 250 MB.') });
    }
    if (withinLimit.length > available) toast({ title: t('You can attach up to four photos or videos') });
    const batch = withinLimit.slice(0, available).map(file => ({ id: crypto.randomUUID(), file, name: file.name, type: file.type }));
    if (!batch.length) return;
    uploadLock.current = true;
    setUploading(true);
    setAttachments(current => instead
      ? current.flatMap(item => item.id === instead.id ? batch : [item])
      : [...current, ...batch]);
    try {
      for (const { id, file } of batch) {
        const controller = new AbortController();
        preparing.current.set(id, controller);
        try {
          // Photos go out scaled and videos compressed, without camera metadata (location),
          // measured as sent.
          let shown = -1;
          const ready = await prepareUpload(file, {
            videos: chatSettings.compressVideos,
            signal: controller.signal,
            onProgress: (fraction) => {
              const percent = Math.floor(fraction * 100);
              if (percent === shown) return;
              shown = percent;
              setAttachments(current => current.map(item => item.id === id ? { ...item, progress: fraction } : item));
            },
          });
          controller.signal.throwIfAborted();
          // An iPhone photo can be shown only now that it is a JPEG.
          if (isHeic(file)) setAttachments(current => current.map(item => item.id === id ? { ...item, file: ready, type: ready.type } : item));
          // A video also gets a cover, a frame of its own. Without one it posts all the same.
          const facts = ready.type.startsWith('video/') ? await readVideoFacts(ready) : undefined;
          controller.signal.throwIfAborted();
          const cover = facts?.poster
            ? upload.mutateAsync(facts.poster).then(tags => sanitizeUrl(tags.find(([name]) => name === 'url')?.[1]), () => undefined)
            : undefined;
          const [tags, size, blurhash, poster] = await Promise.all([
            upload.mutateAsync(ready), facts?.size ?? measureMediaFile(ready), makeBlurhash(facts ? facts.poster : ready), cover,
          ]);
          const url = sanitizeUrl(tags.find(([name]) => name === 'url')?.[1]);
          if (!url) throw new Error(t('The upload server returned an invalid media link.'));
          // Keep the content URL and imeta URL identical, including for extensionless uploads.
          // The size lets every reader reserve the photo's box before it loads.
          const metadata = [['url', url], ['m', ready.type], ...tags.filter(([name]) => name !== 'url' && name !== 'm')];
          if (size && !metadata.some(([name]) => name === 'dim')) metadata.push(['dim', formatDim(size)]);
          if (size) rememberMediaSize(url, size);
          if (blurhash && !metadata.some(([name]) => name === 'blurhash')) metadata.push(['blurhash', blurhash]);
          if (poster) metadata.push(['image', poster]);
          if (facts?.duration) metadata.push(['duration', facts.duration.toFixed(3)]);
          setAttachments(current => current.some(item => item.uploaded?.url === url)
            ? current.filter(item => item.id !== id)
            : current.map(item => item.id === id ? { ...item, name: ready.name, type: ready.type, uploaded: { url, tags: metadata } } : item));
        } catch (error) {
          setAttachments(current => current.filter(item => item.id !== id));
          // Removed by the person while it was being compressed: nothing to report.
          if (!controller.signal.aborted) toast({ title: t('Upload failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
        } finally {
          preparing.current.delete(id);
        }
      }
    } finally {
      uploadLock.current = false;
      setUploading(false);
    }
  };

  const shareFile = async (file: File) => {
    if (busy || uploadLock.current) return;
    if (file.size > MAX_MEDIA_BYTES.file) {
      toast({ title: t('Attachment too large'), description: t('Choose a file up to 250 MB.') });
      return;
    }
    uploadLock.current = true;
    setUploading(true);
    setShared({ name: file.name, size: file.size });
    try {
      const ready = await prepareUpload(file, { videos: chatSettings.compressVideos });
      const [uploaded, size] = await Promise.all([upload.mutateAsync(ready), measureMediaFile(ready).catch(() => undefined)]);
      const url = sanitizeUrl(uploaded.find(([name]) => name === 'url')?.[1]);
      if (!url) throw new Error(t('The upload server returned an invalid media link.'));
      const tags = [
        ['url', url], ['m', (ready.type || 'application/octet-stream').split(';')[0].toLowerCase()],
        ...uploaded.filter(([name, value]) => (name === 'x' || name === 'ox') && value),
        ['size', String(ready.size)], ...(size ? [['dim', formatDim(size)]] : []),
        ['name', ready.name.slice(0, 200)], ['alt', ready.name.slice(0, 200)],
      ];
      // Taken off while it was uploading: it stays off.
      setShared(current => current && { ...current, name: ready.name, size: ready.size, tags });
    } catch (error) {
      setShared(null);
      toast({ title: t('Upload failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      uploadLock.current = false;
      setUploading(false);
    }
  };

  // A GIF is a link, ready at once: nothing to upload. Its title is its description.
  const addGif = (gif: Gif) => {
    const { url, width, height } = gif.full;
    rememberMediaSize(url, { width, height });
    const tags = [['url', url], ['m', gif.mime], ['dim', formatDim({ width, height })], ...(gif.title ? [['alt', gif.title]] : [])];
    setAttachments(current => current.length >= (goal ? 1 : MAX_ATTACHMENTS) || current.some(item => item.uploaded?.url === url)
      ? current
      : [...current, { id: crypto.randomUUID(), name: gif.title || 'GIF', type: gif.mime, uploaded: { url, tags } }]);
  };

  // Files handed in go in once, as soon as there is someone to upload them.
  const filesStarted = useRef(false);
  const attachInitialFiles = useEffectEvent(() => {
    if (filesStarted.current || !owner || !initialFiles?.length) return;
    filesStarted.current = true;
    void addFiles([...initialFiles]);
  });
  useEffect(() => attachInitialFiles(), [owner]);

  if (!user) {
    return (
      <div className={cn('flex items-center justify-between gap-4 border-b px-4 py-4', className)}>
        <p className="text-sm text-muted-foreground">{t('Join to post, reply and like.')}</p>
        <LoginArea className="max-w-40" />
      </div>
    );
  }

  async function sendVoice(note: { file: File; info: VoiceInfo }) {
    if (busy) return;
    setVoiceNote(note);
    setBusy(true);
    try {
      const uploaded = await upload.mutateAsync(note.file);
      const url = sanitizeUrl(uploaded.find(([name]) => name === 'url')?.[1]);
      if (!url) throw new Error(t('The upload server returned an invalid media link.'));
      const hash = uploaded.find(([name]) => name === 'x')?.[1];
      const sent = await actions.voice(url, ['imeta', `url ${url}`, `m ${note.file.type}`, ...(hash ? [`x ${hash}`] : []),
        `waveform ${note.info.waveform}`, `duration ${note.info.duration}`], replyTo);
      setVoiceNote(undefined);
      toast({
        title: replyTo ? t('Replied') : t('Posted'),
        action: <ToastAction altText={t('View post')} onClick={() => navigate(postRoute(sent))}>{t('View post')}</ToastAction>,
      });
      onDone?.();
    } catch (error) {
      toast({ title: t('Could not post'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  const uploads = attachments.flatMap(item => item.uploaded ? [item.uploaded] : []);
  const hasContent = text.trim().length > 0 || attachments.length > 0 || shared !== null;
  /** A post is one thing at a time: a poll, a goal, a thread or a file. */
  const special = poll !== null || goal !== null || title !== null || shared !== null;
  // Voice answers are comments (NIP-22): a plain post takes only written ones.
  const canSpeak = canRecord && (allowDrafts || (!!replyTo && replyTo.kind !== NOTE && !postCommunity(replyTo)));
  const pollReady = !poll || (text.trim().length > 0 && poll.options.filter(option => option.trim()).length >= MIN_POLL_OPTIONS);
  const goalReady = !goal || (text.trim().length > 0 && goal.sats >= 1 && goal.sats <= MAX_NEW_GOAL_SATS);
  const canPost = hasContent && !speaking && pollReady && goalReady && (title === null || title.trim().length > 0) && (!shared || !!shared.tags) && uploads.length === attachments.length && !busy && !uploading && (!exclusive || !!subscribers.data);
  const open = inDialog || focused || dictation.active || busy || uploading || preview || text.trim().length > 0 || attachments.length > 0
    || special || guarded || speaking || scheduleAt !== undefined || splits !== null || exclusive;
  const paying = exclusive ? (subscribers.data ?? []).filter(member => isActive(member, nowSeconds())).length : 0;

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

  const trackMention = (value: string, caret: number | null) => {
    const next = caret === null ? undefined : activeMentionQuery(value, caret);
    if (next?.query !== mentionAt?.query) setMentionIndex(0);
    if (next?.start !== mentionAt?.start || next?.query !== mentionAt?.query) setMentionAt(next);
  };

  const pickMention = (person: ContactProfile) => {
    const element = textareaRef.current;
    if (!mentionAt || !element || busy) return;
    const label = mentionLabel(person.pubkey, publicName(person.pubkey, person.metadata), mentions);
    const caret = Math.max(element.selectionStart, mentionAt.start + 1);
    const end = mentionAt.start + label.length + 1;
    setText(text.slice(0, mentionAt.start) + label + ' ' + text.slice(caret));
    setMentions(current => [...current.filter(mention => mention.label !== label), { label, pubkey: person.pubkey }]);
    setMentionAt(undefined);
    requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(end, end);
    });
  };

  const pickCommand = (command: NostrEvent) => {
    const next = `/${tagOf(command, 'command')} `;
    setText(next);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(next.length, next.length);
    });
  };

  /** What is written, with each "@Name" as the `nostr:npub…` reference that tags and notifies them. */
  const written = encodePostMentions(text.trim(), mentions);

  const submit = async () => {
    if (!canPost || dictation.active || uploadLock.current) return;
    setBusy(true);
    const content = [written, ...uploads.map(item => item.url)].filter(Boolean).join('\n');
    const imeta = uploads.map(item => ['imeta', ...item.tags.filter(([, value]) => value).map(([name, value]) => `${name} ${value}`)]);
    const split = splits && allowDrafts ? zapSplitTags(splits, splitRelay) : [];
    const guard = [...(guarded && allowDrafts ? [['-']] : []), ...(worked ? [askForWork()] : [])];
    const tags = [...imeta, ...emoji.tags(text), ...split, ...guard];
    let sent: NostrEvent | undefined;
    try {
      if (exclusive && allowDrafts) {
        const now = nowSeconds();
        const recipients = (subscribers.data ?? []).filter(member => isActive(member, now)).map(member => member.subscriber);
        const tier = tiers.find(item => item.d === OWN_TIER_D) ?? tiers[0];
        if (!tier) throw new Error(t('Offer a subscription first.'));
        const { sent, total } = await deliverExclusive(content, [...contentTags(content), ...imeta, ...emoji.tags(text)], { address: tier.address, recipients });
        if (sent === 0) throw new Error(t('It did not go out. Check your connection and try again.'));
        toast(sent < total ? { title: t('Sent to subscribers'), description: tf('{n} copies did not go out.', { n: total - sent }) } : { title: t('Sent to subscribers') });
      } else if (poll && allowDrafts) {
        const endsAt = poll.days ? Math.floor(Date.now() / 1000) + poll.days * 86_400 : undefined;
        await actions.poll(written, newPollTags({ options: poll.options, multiple: poll.multiple, endsAt, relays: [] }), [...emoji.tags(text), ...split, ...guard]);
      } else if (goal && allowDrafts) {
        const closedAt = goal.days ? Math.floor(Date.now() / 1000) + goal.days * 86_400 : undefined;
        // The first photo is the goal's picture; anything else stays in the text.
        const cover = uploads.find(item => item.tags.some(([name, value]) => name === 'm' && value?.startsWith('image/')));
        const description = [written, ...uploads.filter(item => item !== cover).map(item => item.url)].filter(Boolean).join('\n');
        await actions.goal(description, { title: text, sats: goal.sats, closedAt, image: cover?.url }, tags);
      } else if (title !== null && allowDrafts) sent = await actions.thread(title, content, tags);
      else if (shared?.tags && allowDrafts) sent = await actions.file(written, shared.tags, tags);
      else if (scheduleAt !== undefined && allowDrafts) {
        if (scheduleAt - Date.now() < 60_000) throw new Error(t('Choose a time in the future.'));
        const draft = snapshot();
        const event = await actions.signScheduled(content, tags, Math.floor(scheduleAt / 1000));
        putScheduled(user.pubkey, { id: draft.id, event, draft });
        toast({ title: t('Scheduled'), description: formatPostTime(scheduleAt) });
      } else if (community) await actions.communityPost(community, content, tags);
      else if (wall) await actions.wallPost(wall.pubkey, content, tags);
      else if (about) await actions.commentOn(about, content, tags);
      else if (quote) sent = await actions.quote(quote, content, nip19.neventEncode({ id: quote.id, author: quote.pubkey, kind: quote.kind }), tags);
      else if (replyTo) sent = await actions.reply(replyTo, content, tags);
      else sent = await actions.post(content, tags);
      if (sent) void slash.deliver(sent);
      if (scheduleAt === undefined && !exclusive) {
        // A way straight to what was just sent, as on X.
        const path = sent ? postRoute(sent) : undefined;
        toast({
          title: replyTo ? t('Replied') : t('Posted'),
          action: path ? <ToastAction altText={t('View post')} onClick={() => navigate(path)}>{t('View post')}</ToastAction> : undefined,
        });
      }
      if (draftId) removeDraft(user.pubkey, draftId);
      if (replySlot) {
        replySent.current = true;
        saveReplyAutosave(user.pubkey, replySlot, undefined);
      }
      setPreview(false);
      setText('');
      setMentions([]);
      setMentionAt(undefined);
      emoji.clear();
      setAttachments([]);
      setDraftId(undefined);
      setScheduleAt(undefined);
      setPoll(null);
      setGoal(null);
      setTitle(null);
      setShared(null);
      setGuarded(false);
      setWorked(false);
      setSplits(null);
      setExclusive(false);
      onDone?.();
    } catch (error) {
      toast({ title: t('Could not post'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  /** Put a saved draft in the composer. What was being written is kept as a draft of its own. */
  const openDraft = (draft: PostDraft, at?: number) => {
    if (dirty) putDraft(user.pubkey, snapshot());
    const opened = decodePostMentions(draft.text, queryClient);
    setText(opened.text);
    setMentions(opened.mentions);
    setTitle(draft.title ?? null);
    setPoll(null);
    setGoal(null);
    setShared(null);
    setMentionAt(undefined);
    setAttachments(fromDraft(draft.media));
    emoji.replace(readCustomEmoji(draft.emojis));
    setDraftId(draft.id);
    setScheduleAt(at !== undefined && at - Date.now() >= 60_000 ? at : undefined);
    setPreview(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    const chord = event.metaKey || event.ctrlKey || event.altKey;
    if (choices > 0 && !chord) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setMentionIndex((activeSuggestion + step + choices) % choices);
        return;
      }
      if ((event.key === 'Enter' && !event.shiftKey) || (event.key === 'Tab' && !event.shiftKey)) {
        event.preventDefault();
        if (commands.length) pickCommand(commands[activeSuggestion]);
        else pickMention(suggestions[activeSuggestion]);
        return;
      }
      if (event.key === 'Escape') {
        // Only the list closes: the dialog around it stays (see ComposeDialog).
        event.preventDefault();
        event.stopPropagation();
        setMentionAt(undefined);
        setClosedSlash(text);
        return;
      }
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    }
  };

  const Body = inDialog ? DialogBody : 'div';
  const Footer = inDialog ? DialogFooter : 'div';

  return (
    <div
      data-open={open}
      className={cn('flex min-w-0 flex-col', inDialog ? 'min-h-0 flex-auto' : 'px-4 py-3', className)}
      onPointerDownCapture={() => {
        pressedInside.current = true;
        pressedAt.current = performance.now();
      }}
      onFocus={() => {
        clearTimeout(leaving.current);
        setFocused(true);
      }}
      onBlur={(event) => {
        // Focus moved on with the keyboard. A press is judged by where it lands instead:
        // Safari does not focus a pressed button, and that must not hide the tools under it.
        if (!event.relatedTarget || !document.hasFocus()) return;
        // Pressing one of the composer's own buttons: Safari then gives focus to whatever
        // focusable thing is around the composer (the page's scroller), which is not leaving it.
        if (performance.now() - pressedAt.current < 700) return;
        // Focus that stays within the composer is not leaving it either.
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        clearTimeout(leaving.current);
        leaving.current = setTimeout(() => setFocused(false));
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        void addFiles([...event.dataTransfer.files]);
      }}
    >
      {/* In the dialog the rail sits over the body's own side padding (see .overlay-rail). */}
      <Body className={inDialog ? 'overlay-rail' : undefined}>
        {inDialog && replyTo && (
          <div className="flex gap-3 px-4 pt-3">
            <UserAvatar pubkey={replyTo.pubkey} className="size-10 shrink-0" />
            <div className="min-w-0">
              <AuthorName pubkey={replyTo.pubkey} className="font-bold" />
              <MessageText content={replyTo.content} emojiTags={replyTo.tags} previews={false} className="line-clamp-4 text-[15px] text-muted-foreground" />
              <p className="mt-2 text-sm text-muted-foreground">{t('Replying to')}{' '}<AuthorName pubkey={replyTo.pubkey} className="font-medium text-primary" /></p>
            </div>
          </div>
        )}
        <div className={cn('flex gap-3', inDialog && 'px-4 py-3')}>
          <UserAvatar pubkey={user.pubkey} className="size-10 shrink-0" />
          <div className="min-w-0 flex-1">
            {title !== null && allowDrafts && (
              <Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} dir="auto" disabled={busy} autoFocus
                placeholder={t('Title')} aria-label={t('Title')} className="mb-1 h-11 rounded-xl text-base font-semibold" />
            )}
            {preview && text.trim() && (
              <section aria-label={t('Post preview')} className="min-h-16 py-2 text-lg leading-7">
                <MessageText content={written} emojiTags={emoji.tags(text)} hashtags />
              </section>
            )}
            <ScrollArea asChild className="w-full" hidden={preview || speaking}>
              <textarea
                hidden={preview || speaking}
                disabled={busy}
                ref={textareaRef}
                // The composer opens because the user chose to write.
                autoFocus={autoFocus}
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  trackMention(event.target.value, event.target.selectionStart);
                }}
                onSelect={(event) => trackMention(event.currentTarget.value, event.currentTarget.selectionStart)}
                onBlur={() => { setMentionAt(undefined); setClosedSlash(text); }}
                onFocus={() => setClosedSlash(undefined)}
                onKeyDown={onKeyDown}
                aria-autocomplete="list"
                data-mention-open={choices > 0 || undefined}
                aria-controls={choices > 0 ? mentionListId : undefined}
                aria-activedescendant={choices > 0 ? `${mentionListId}-${activeSuggestion}` : undefined}
                onPaste={(event) => {
                  const files = [...event.clipboardData.files];
                  if (files.length > 0) {
                    event.preventDefault();
                    void addFiles(files);
                  }
                }}
                rows={open ? 2 : 1}
                dir="auto"
                placeholder={replyTo ? t('Post your reply') : quote ? t('Add a comment') : community ? tf('Post in {name}', { name: community.name }) : wall ? (wall.pubkey === owner ? t('Write on your wall') : tf("Write on {name}'s wall", { name: wall.name })) : about ? t('Add a comment') : poll ? t('Ask a question') : goal ? t('What is it for?') : t('What is happening?')}
                aria-label={replyTo ? t('Reply') : t('Post')}
                className="w-full resize-none bg-transparent px-3 py-2 text-lg leading-7 rounded-md outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
            </ScrollArea>
            {(dictation.active || dictation.choosing) && <Suspense fallback={null}><DictationBar dictation={dictation} className="mt-2" /></Suspense>}
            {voice.phase === 'review' && voice.review ? (
              <VoiceReviewBar recording={voice.review} onCancel={voice.cancel} onSend={voice.send} />
            ) : voice.phase !== 'idle' ? (
              <VoiceRecordingBar seconds={voice.seconds} live={voice.live} starting={voice.phase === 'starting'} max={MAX_VOICE_NOTE_SECONDS}
                onCancel={voice.cancel} onStop={voice.stop} onSend={voice.send} />
            ) : voiceNote && (
              <div role="status" className="flex min-h-11 items-center gap-2 rounded-xl border ps-3 pe-1 text-sm">
                {busy ? <Loader2 aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" /> : <Mic aria-hidden="true" className="size-4 shrink-0" />}
                <span className="min-w-0 flex-1 truncate">{busy ? t('Uploading') : t('Not sent')}</span>
                {!busy && (
                  <>
                    <Button type="button" variant="ghost" size="sm" className="rounded-full" onClick={() => void sendVoice(voiceNote)}><RotateCcw /> {t('Try again')}</Button>
                    <Button type="button" variant="ghost" size="icon" className="rounded-full" aria-label={t('Delete recording')} onClick={() => setVoiceNote(undefined)}><Trash2 /></Button>
                  </>
                )}
              </div>
            )}
            {!preview && <CommandList id={mentionListId} commands={commands} activeIndex={activeSuggestion} onPick={pickCommand} />}
            {!preview && !commands.length && <MentionList id={mentionListId} people={suggestions} activeIndex={activeSuggestion} onPick={pickMention} />}

            {editingMedia && (
              <Suspense fallback={null}>
                <MediaEditor file={editingMedia.file} onClose={() => setEditingMedia(undefined)} onDone={(file) => {
                  void addFiles([file], { id: editingMedia.id });
                }} />
              </Suspense>
            )}
            {attachments.length > 0 && (
              <div className="media-gallery mt-2">
                {attachments.map(({ id, file, name, type, uploaded, progress }) => {
                  const alt = uploaded ? altTextOf(uploaded.tags) : '';
                  return (
                    <figure key={id} className="flex min-w-0 flex-col overflow-hidden rounded-xl border bg-muted/50">
                      <div className="grid flex-1 place-items-center">
                        {file && isHeic(file) ? <Skeleton className="aspect-[4/3] w-full rounded-none" /> : file ? <LocalMediaPreview file={file} uploadedUrl={uploaded?.url} />
                          : uploaded && (type.startsWith('video/')
                            ? <BlobVideo src={uploaded.url} />
                            : <BlobImage src={uploaded.url} alt={alt || name} lazy={false} imgClassName="media-contain" />)}
                      </div>
                      <figcaption className="flex min-w-0 items-center gap-2 bg-card ps-3 pe-1 text-xs text-muted-foreground">
                        {!uploaded && <Loader2 role="status" aria-label={t('Uploading')} className="size-4 shrink-0 motion-safe:animate-spin" />}
                        {!uploaded && progress !== undefined && progress < 1 ? (
                          <span role="status" className="min-w-0 flex-1 truncate font-medium tabular-nums text-foreground">{tf('Compressing {n}%', { n: Math.round(progress * 100) })}</span>
                        ) : (
                          <span dir="auto" className="min-w-0 flex-1 truncate">{name}</span>
                        )}
                        {uploaded && type.startsWith('image/') && (
                          <Button type="button" variant={alt ? 'secondary' : 'ghost'} size="sm" disabled={busy} onClick={() => setDescribing(id)}
                            aria-label={alt ? t('Edit photo description') : t('Describe photo')}
                            className="h-8 shrink-0 gap-1 rounded-full px-2.5 text-xs font-bold tracking-wide">
                            {alt && <Check aria-hidden="true" className="size-3.5" />}ALT
                          </Button>
                        )}
                        {file && editableMedia(file) && (
                          <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full" disabled={busy || uploading}
                            aria-label={tf('Edit {name}', { name })} title={t('Edit')} onClick={() => setEditingMedia({ id, file })}>
                            <Pencil className="size-4" />
                          </Button>
                        )}
                        <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full"
                          disabled={busy} aria-label={type.startsWith('video/') ? t('Remove video') : t('Remove photo')}
                          onClick={() => {
                            preparing.current.get(id)?.abort();
                            setAttachments(current => current.filter(item => item.id !== id));
                          }}>
                          <X className="size-4" />
                        </Button>
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
            )}

            {writing && <Suspense fallback={null}><WriteDialog draft={text} forWhat="post" onUse={setText} onClose={() => { setWriting(false); requestAnimationFrame(() => textareaRef.current?.focus()); }} /></Suspense>}
            {describing && (() => {
              const item = attachments.find(attachment => attachment.id === describing);
              if (!item?.uploaded) return null;
              const { url, tags } = item.uploaded;
              return (
                <AltTextDialog value={altTextOf(tags)} preview={url} onClose={() => setDescribing(undefined)}
                  onSave={alt => setAttachments(current => current.map(attachment => attachment.id === describing && attachment.uploaded
                    ? { ...attachment, uploaded: { ...attachment.uploaded, tags: withAltText(attachment.uploaded.tags, alt) } }
                    : attachment))} />
              );
            })()}


            {poll && <PollEditor value={poll} onChange={setPoll} onRemove={() => setPoll(null)} disabled={busy} />}
            {goal && <GoalEditor value={goal} onChange={setGoal} onRemove={() => setGoal(null)} disabled={busy} />}

            {shared && (
              <div className="mt-2 flex min-h-12 items-center gap-3 rounded-xl border bg-muted/40 ps-3 pe-1 text-sm">
                {shared.tags ? <Paperclip aria-hidden="true" className="size-4 shrink-0" />
                  : <Loader2 role="status" aria-label={t('Uploading')} className="size-4 shrink-0 motion-safe:animate-spin" />}
                <span className="min-w-0 flex-1 truncate font-medium" dir="auto">{shared.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatBytes(shared.size)}</span>
                <Button type="button" variant="ghost" size="icon" className="shrink-0 rounded-full" disabled={busy} aria-label={t('Remove file')} onClick={() => setShared(null)}><X className="size-4" /></Button>
              </div>
            )}

            {guarded && allowDrafts && (
              <p role="status" className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
                <ShieldCheck aria-hidden="true" className="size-4 shrink-0" /> {t('Relays take it only from you.')}
              </p>
            )}

            {worked && (
              <p role="status" className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
                <Cpu aria-hidden="true" className="size-4 shrink-0" /> {busy ? t('Working on it. This can take a minute.') : t('Sending takes longer, but strict relays accept it.')}
              </p>
            )}

            {scheduleAt !== undefined && (
              <div className="mt-2">
                <ScheduleChip at={scheduleAt} onEdit={() => setScheduling(true)} onClear={() => setScheduleAt(undefined)} />
              </div>
            )}

            {splits && allowDrafts && (
              <div className="mt-2">
                <ZapSplitChip splits={splits} onEdit={() => setSplitting(true)} onClear={() => setSplits(null)} />
              </div>
            )}

            {exclusive && allowDrafts && (
              <p role="status" className="mt-2 flex items-center gap-1.5 rounded-xl bg-amber-400/15 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
                <Lock aria-hidden="true" className="size-4 shrink-0" />
                {!subscribers.data ? t('Finding your subscribers…')
                  : paying ? tf('Only your {n} subscribers see this.', { n: paying.toLocaleString(locale()) })
                  : t('No subscribers yet. Only you will see it.')}
              </p>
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

      <input
        ref={fileRef}
        type="file"
        accept="image/*,.heic,.heif,video/*"
        multiple
        className="hidden"
        tabIndex={-1}
        onChange={(event) => {
          void addFiles([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
      <input ref={sharedRef} type="file" className="hidden" tabIndex={-1} aria-label={t('Share file')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void shareFile(file);
          event.target.value = '';
        }}
      />
      {open && <Footer data-composer-tools="" className={cn('flex flex-row flex-wrap items-center justify-start gap-1 border-t pt-2 sm:justify-start', inDialog ? 'px-4 pb-3' : 'ms-[3.25rem] mt-2 animate-in fade-in-0 slide-in-from-top-1 duration-200')}>
        <Button
          variant="ghost"
          size="icon"
          className={toolClass}
          title={t('Add photos or videos')}
          aria-label={t('Add photos or videos')}
          disabled={attachments.length >= (goal ? 1 : MAX_ATTACHMENTS) || uploading || busy || poll !== null || shared !== null || speaking}
          onClick={() => fileRef.current?.click()}
        >
          {uploading ? <Loader2 className="animate-spin" /> : <ImagePlus className="size-5" />}
        </Button>
        <EmojiPicker onSelect={(token, definition) => { emoji.remember(definition); insertText(token); }}
          onGif={attachments.length >= (goal ? 1 : MAX_ATTACHMENTS) || poll !== null || shared !== null || speaking ? undefined : addGif}>
          <Button type="button" variant="ghost" size="icon" className={toolClass} aria-label={t('Emoji, GIFs and stickers')} title={t('Emoji, GIFs and stickers')} disabled={busy || preview || speaking}>
            <Smile />
          </Button>
        </EmojiPicker>
        <DictationButton dictation={dictation} className={cn(toolClass, dictation.active && 'bg-amber-500/15')} disabled={busy || preview || speaking} />
        {/* Everything else, by name: the row stays short on a phone. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className={cn(toolClass, 'relative data-[state=open]:bg-amber-500/15')}
              aria-label={allowDrafts && savedCount > 0 ? `${t('More')}, ${tf('Drafts ({n})', { n: savedCount })}` : t('More')}
              title={t('More')} disabled={busy || speaking}>
              <CirclePlus />
              {allowDrafts && savedCount > 0 && (
                <span aria-hidden="true" className="absolute top-1 end-1 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] leading-4 font-bold text-primary-foreground tabular-nums">
                  {savedCount > 9 ? '9+' : new Intl.NumberFormat(locale()).format(savedCount)}
                </span>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" collisionPadding={8} className="w-60 rounded-2xl p-1.5 motion-reduce:animate-none"
            onCloseAutoFocus={(event) => {
              if (keepFocus.current) event.preventDefault();
              keepFocus.current = false;
            }}>
            {canSpeak && (
              <ToolItem icon={Mic} label={t('Record voice')} disabled={hasContent || special || scheduleAt !== undefined || splits !== null || guarded || exclusive}
                onSelect={() => void voice.start().catch((error: unknown) => toast({ title: t('Could not record'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }))} />
            )}
            {allowDrafts && (
              <>
                <ToolItem icon={Heading} label={title !== null ? t('Remove title') : t('Add title')} on={title !== null}
                  disabled={scheduleAt !== undefined || exclusive || poll !== null || goal !== null || shared !== null}
                  onSelect={() => {
                    keepFocus.current = title === null;
                    setTitle(title === null ? '' : null);
                  }} />
                <ToolItem icon={Paperclip} label={t('Share file')} on={shared !== null}
                  disabled={scheduleAt !== undefined || exclusive || special || attachments.length > 0 || uploading}
                  onSelect={() => sharedRef.current?.click()} />
                <ToolItem icon={ListChecks} label={poll ? t('Remove poll') : t('Add poll')} on={poll !== null}
                  disabled={attachments.length > 0 || scheduleAt !== undefined || goal !== null || title !== null || shared !== null || exclusive}
                  onSelect={() => setPoll(poll ? null : NEW_POLL)} />
                <ToolItem icon={Target} label={goal ? t('Remove goal') : t('Add zap goal')} on={goal !== null}
                  disabled={attachments.length > 1 || scheduleAt !== undefined || poll !== null || title !== null || shared !== null || exclusive}
                  onSelect={() => setGoal(goal ? null : NEW_GOAL)} />
                <ToolItem icon={CalendarClock} label={t('Schedule post')} on={scheduleAt !== undefined}
                  disabled={special || guarded || worked || exclusive}
                  onSelect={() => setScheduling(true)} />
                <ToolItem icon={Split} label={t('Split zaps')} on={splits !== null} disabled={exclusive} onSelect={() => setSplitting(true)} />
                <ToolItem icon={ShieldCheck} label={t('Protected')} on={guarded} disabled={exclusive || scheduleAt !== undefined}
                  onSelect={() => setGuarded(!guarded)} />
                {tiers.length > 0 && (
                  <ToolItem icon={Lock} label={t('Subscribers only')} on={exclusive}
                    disabled={special || guarded || worked || scheduleAt !== undefined || splits !== null}
                    onSelect={() => setExclusive(!exclusive)} />
                )}
                <DropdownMenuSeparator className="mx-1" />
              </>
            )}
            {ai.offered && <ToolItem icon={Sparkles} label={t('Write with the assistant')} disabled={preview || busy} onSelect={() => setWriting(true)} />}
            <ToolItem icon={Cpu} label={t('Proof of work')} on={worked} disabled={exclusive || scheduleAt !== undefined} onSelect={() => setWorked(!worked)} />
            <ToolItem icon={Hash} label={t('Insert hashtag')} disabled={preview}
              onSelect={() => {
                keepFocus.current = true;
                insertText('#', true);
              }} />
            <ToolItem icon={Eye} label={t('Preview post')} disabled={preview || !hasContent} onSelect={() => setPreview(true)} />
            {allowDrafts && savedCount > 0 && <ToolItem icon={FileText} label={t('Drafts')} count={savedCount} onSelect={() => setDraftsOpen(true)} />}
          </DropdownMenuContent>
        </DropdownMenu>
        {preview && (
          <Button
            variant="ghost"
            size="icon"
            className={cn(toolClass, 'bg-amber-500/15')}
            aria-label={t('Edit text')}
            title={t('Edit text')}
            disabled={busy}
            onClick={() => {
              setPreview(false);
              requestAnimationFrame(() => textareaRef.current?.focus());
            }}
          >
            <Pencil />
          </Button>
        )}
        <div className="ms-auto flex items-center gap-2">
          {text && <CharacterRing count={characterCount} />}
          <Button className="rounded-full px-5 font-bold" disabled={!canPost || dictation.active} onClick={() => void submit()}>
            {busy && <Loader2 className="animate-spin" />}
            {scheduleAt !== undefined ? t('Schedule') : replyTo ? t('Reply') : t('Post')}
          </Button>
        </div>
      </Footer>}
      {scheduling && <ScheduleDialog value={scheduleAt} onChange={setScheduleAt} onOpenChange={setScheduling} />}
      {splitting && <ZapSplitEditor value={splits} onChange={setSplits} onOpenChange={setSplitting} />}
      {draftsOpen && <DraftsDialog owner={user.pubkey} onOpen={openDraft} onOpenChange={setDraftsOpen} />}
    </div>
  );
}

/** The composer in a dialog: new post (mobile button), reply or quote. Closing with a draft asks first. */
export function ComposeDialog({
  open,
  onOpenChange,
  initialText,
  initialFiles,
  replyTo,
  quote,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialText?: string;
  initialFiles?: readonly File[];
  replyTo?: NostrEvent;
  quote?: NostrEvent;
}) {
  const dirty = useRef(false);
  const [asking, setAsking] = useState(false);
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const draft = useRef<(() => PostDraft) | null>(null);
  // A new post can be kept for later; a reply or quote is only kept or thrown away.
  const canSave = !replyTo && !quote && !!user;
  const saveDraft = () => {
    const current = draft.current?.();
    if (user && current) {
      putDraft(user.pubkey, current);
      toast({ title: t('Draft saved') });
    }
    close();
  };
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
        <DialogContent flush className="max-h-[90dvh] gap-0 sm:max-w-xl" onClick={(event) => event.stopPropagation()}
          onEscapeKeyDown={(event) => {
            // Escape with the mention list open closes the list, not the window.
            if (event.target instanceof HTMLElement && event.target.dataset.mentionOpen) event.preventDefault();
          }}>
          <DialogHeader className="px-4 pt-4">
            <DialogTitle>{replyTo ? t('Reply') : quote ? t('Quote') : t('New post')}</DialogTitle>
            <DialogDescription className="sr-only">{t('Write and publish to Nostr.')}</DialogDescription>
          </DialogHeader>
          <PostComposer inDialog initialText={initialText} initialFiles={initialFiles} replyTo={replyTo} quote={quote} onDirty={onDirty} onDone={close} draftRef={draft} autoFocus />
        </DialogContent>
      </Dialog>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent onClick={(event) => event.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>{canSave ? t('Save this draft?') : t('Discard this draft?')}</AlertDialogTitle>
            {canSave && <AlertDialogDescription>{t('Find it later under Drafts.')}</AlertDialogDescription>}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Keep editing')}</AlertDialogCancel>
            <AlertDialogAction variant={canSave ? 'outline' : 'destructive'} onClick={close}>{t('Discard')}</AlertDialogAction>
            {canSave && <AlertDialogAction onClick={saveDraft}>{t('Save draft')}</AlertDialogAction>}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
