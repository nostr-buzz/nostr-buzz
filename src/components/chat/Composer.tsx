import { ScrollArea } from '@/components/ui/scroll-area';
import { isolateHistory } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import type { NostrMetadata } from '@nostrify/nostrify';
import { useNostrLogin } from '@nostrify/react/login';
import { useQueryClient } from '@tanstack/react-query';
import { AudioLines, Bell, BellOff, Bold, CalendarClock, Code, EyeOff, Italic, ListChecks, type LucideIcon, Strikethrough, ChartBar, Check, CircleDollarSign, FileIcon, Gamepad2, MapPin, MessageSquareText, Mic, Paperclip, Pencil, Plus, Puzzle, ReceiptText, Reply, SendHorizontal, Smile, Sparkles, Video, X, Zap } from 'lucide-react';
import { type ClipboardEvent, type KeyboardEvent, type PointerEvent, type Ref, Suspense, useCallback, useEffect, useEffectEvent, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { BuzzButton } from '@/components/chat/BuzzButton';
import { VoiceRecordingBar, VoiceReviewBar } from '@/components/media/VoiceBars';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { VideoNoteRecorder } from '@/components/chat/VideoNoteRecorder';
import { MentionSuggestions, PreviewText } from '@/components/chat/MentionSuggestions';
import { RequestPaymentDialog } from '@/components/chat/RequestPaymentDialog';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { SendSatsDialog } from '@/components/chat/SendSatsDialog';
import { SplitBillDialog } from '@/components/chat/SplitBillDialog';
import { SharedListDialog } from '@/components/chat/SharedListDialog';
import { ChatPollDialog } from '@/components/chat/ChatPollDialog';
import { ScheduledMessagesButton } from '@/components/chat/ScheduledMessages';
import { ScheduleDialog } from '@/components/ScheduleDialog';
import { ShareLocationDialog } from '@/components/chat/ShareLocationDialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { SavedReplySuggestions } from '@/components/chat/SavedReplySuggestions';
import { useAi } from '@/hooks/useAi';
import { useDictation } from '@/hooks/useDictation';
import { DictationButton } from '@/components/dictation/DictationButton';
import { between } from '@/lib/dictation/text';
import { onPutInChat } from '@/lib/ai/assistant';
import { useSavedReplies } from '@/hooks/useSavedReplies';
import { repliesFor, type SavedReply } from '@/lib/savedReplies';
import { MessageEditor } from '@/components/chat/MessageEditor';
import { formatPicked, type TextFormat } from '@/components/chat/messageFormat';
import { ViewOnceToggle } from '@/components/chat/ViewOnceToggle';
import { SharedPostCard } from '@/components/chat/SharedPostCard';
import { AuthorName } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCustomEmoji } from '@/hooks/useCustomEmoji';
import { useDM } from '@/hooks/useDM';
import { useSlowMode } from '@/hooks/useSlowMode';
import { useToast } from '@/hooks/useToast';
import { useVoiceRecorder, voiceRecordingSupported } from '@/hooks/useVoiceRecorder';
import { onCallMail, takeCallMail } from '@/lib/calls/callMail';
import { type VideoNoteRecording, videoNoteSupported } from '@/hooks/useVideoNoteRecorder';
import { readCustomEmoji, type CustomEmoji } from '@/lib/customEmoji';
import { viewableKind } from '@/lib/dm/attachment';
import { ALBUM_MAX, newAlbumId } from '@/lib/dm/album';
import { SlowModeError } from '@/lib/groups/slowMode';
import { topicRoom } from '@/lib/groups/topics';
import { JUMP_TO_MESSAGE_EVENT, messagePreview } from '@/lib/dm/conversation';
import { MuteDialog } from '@/components/chat/MuteDialog';
import { isEditable } from '@/lib/dm/editable';
import { loadDraft, loadDraftEmoji, privateReplyDraftId, restoreSocialReplyDraft, saveDraft, saveDraftEmoji, setSocialReplyDraft, useSocialReplyDraft } from '@/lib/drafts';
import { putScheduledMessage } from '@/lib/dm/scheduledMessages';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { displayName, publicName, formatBytes, formatClock, shortNpub } from '@/lib/format';
import { safeMediaType } from '@/lib/media/blobs';
import { editableMedia, videoCompressionSupported } from '@/lib/media/compress';
import { activeMentionQuery, encodeMentions, type Mention } from '@/lib/mentions';
import { foldText } from '@/lib/search';
import { chatReference, type ChatReference } from '@/lib/social/chatReference';
import { formatPostTime } from '@/lib/social/postQueue';
import { cn } from '@/lib/utils';
import { focusKeyboardAnchor } from '@/lib/visualViewport';

import type { Gif } from '@/lib/gifs';
import { rememberMediaSize } from '@/lib/media/dimensions';
import { t, tf } from '@/lib/i18n';

import { miniAppInviteText } from '@/lib/miniapps';
import { lazy } from '@/lib/lazy';

const MediaEditor = lazy(() => import('@/components/media/MediaEditor').then((module) => ({ default: module.MediaEditor })));
const MiniAppsDialog = lazy(() => import('@/components/miniapps/MiniAppsDialog'));
const NewGameDialog = lazy(() => import('@/components/chat/NewGameDialog').then((module) => ({ default: module.NewGameDialog })));
const DictationBar = lazy(() => import('@/components/dictation/DictationBar').then((module) => ({ default: module.DictationBar })));
const WriteDialog = lazy(() => import('@/components/assistant/WriteDialog').then((module) => ({ default: module.WriteDialog })));
const SavedRepliesDialog = lazy(() => import('@/components/chat/SavedRepliesDialog').then((module) => ({ default: module.SavedRepliesDialog })));
const MAX_SUGGESTIONS = 6;

const MAX_FILE_SIZE = 100 * 1024 * 1024;
/** A video this big can still go out once compressed (it must end up under 100 MB). */
const MAX_VIDEO_SOURCE = 500 * 1024 * 1024;
/**
 * After a send the button stays a (dimmed) send button this long before it turns into BUZZ,
 * so a quick second tap never shakes the other person's phone by accident.
 */
const BUZZ_GUARD_MS = 4000;
/** Keeps a private reply's send button disabled across its remount (a double tap). */
const PRIVATE_GUARD_MS = 700;
/** Holding Send this long offers to send later. */
const LONG_PRESS_MS = 500;

export interface ComposerHandle {
  focus(): void;
  /** Files dropped on the chat: they wait above the box, for a caption and Send. */
  offerFiles(files: File[]): void;
}

interface ComposerProps {
  ref?: Ref<ComposerHandle>;
  conversation: Conversation;
  replyTo: ChatMessage | null;
  /** The part of the replied message to quote. */
  replyQuote?: string;
  editing: ChatMessage | null;
  /** Text for the edited message, when an edit failed to send and comes back. */
  editText?: string;
  onCancelReply: () => void;
  /** Leave the edit. With `keepFocus` (saved, or left with Escape or Down) the empty box that follows keeps the focus, as after sending. */
  onCancelEdit: (keepFocus?: boolean) => void;
  /** An edit could not be sent: open it again with this text. */
  onEditFailed?: (message: ChatMessage, text: string) => void;
  /** Edit another of the user's messages, picked with the Up and Down keys. */
  onEdit?: (message: ChatMessage) => void;
  /** Group name to attach until the room has one. */
  subject?: string;
  /** The group topic this box writes to. Each keeps its own draft. */
  topic?: string;
}

/**
 * Message input. Remount it (via `key`) when the conversation or edited message
 * changes so the initial text is picked up without effects.
 */
export function Composer(props: ComposerProps) {
  const { logins } = useNostrLogin();
  const owner = logins[0]?.pubkey ?? '';
  const recipient = props.conversation.id;
  const uri = useSocialReplyDraft(owner, recipient);
  const source = useMemo(() => uri ? chatReference(uri) : undefined, [uri]);
  const socialReply = !props.editing && !props.replyTo && source?.author === recipient ? source : undefined;
  const draftId = socialReply ? privateReplyDraftId(owner, recipient) : props.topic ? topicRoom(recipient, props.topic) : recipient;
  // The editor remounts when a private reply returns to the ordinary draft. Keep
  // the send-button guard across that transition so a double tap cannot send it.
  const [justSent, setJustSent] = useState<'message' | 'private'>();
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const onSendStart = () => {
    setJustSent(socialReply ? 'private' : 'message');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setJustSent(undefined), socialReply ? PRIVATE_GUARD_MS : BUZZ_GUARD_MS);
  };
  const group = props.conversation.group;
  if (group?.channel !== undefined && group.readOnly && !group.removed && !group.isMuted) return <ChannelFooter conversationId={props.conversation.id} />;
  return <ChatComposer key={`${owner}:${draftId}:${socialReply?.uri ?? ''}`} {...props}
    owner={owner} draftId={draftId} socialReply={socialReply} clearSocialReply={() => setSocialReplyDraft(owner, recipient, '')}
    restoreSocialReply={(text, emojis) => {
      if (socialReply) restoreSocialReplyDraft(owner, recipient, socialReply.uri, text, emojis);
    }}
    justSent={justSent} onSendStart={onSendStart} />;
}

function ChatComposer({ ref, conversation, replyTo, replyQuote, editing, editText, onCancelReply, onCancelEdit, onEditFailed, onEdit, subject, topic, owner, draftId, socialReply, clearSocialReply, restoreSocialReply, justSent, onSendStart }: ComposerProps & {
  owner: string;
  draftId: string;
  socialReply?: ChatReference;
  clearSocialReply: () => void;
  /** A private reply failed to send: bring it back with its text (the editor has remounted by then). */
  restoreSocialReply: (text: string, emojis: CustomEmoji[]) => void;
  justSent?: 'message' | 'private';
  onSendStart: () => void;
}) {
  const { sendTyping, sendText, sendFile, editMessage, canEncrypt: signerCanEncrypt, canSendBasic, usesBasicSecurity } = useDM();
  const removed = !!conversation.group?.removed;
  const mutedHere = !!conversation.group?.isMuted;
  const basic = usesBasicSecurity(conversation.id);
  const [picked, setPicked] = useState(false);
  /** The message list's box, where the formatting buttons are drawn. */
  const [chatPane, setChatPane] = useState<Element | null>(null);
  const findChatPane = useCallback((box: HTMLElement | null) => {
    let pane: Element | null = null;
    for (let parent = box?.parentElement; parent && !pane; parent = parent.parentElement) pane = parent.querySelector('[data-keyboard-lift-next]');
    setChatPane(pane);
  }, []);
  const canEncrypt = (basic ? canSendBasic : signerCanEncrypt) && !conversation.group?.readOnly;
  /** Slow mode: seconds until the next message may go. Writing it and changing an earlier one never wait. */
  const wait = useSlowMode(conversation);
  const { settings } = useChatSettings();
  const { toast } = useToast();
  const [text, setText] = useState(() => (editing ? editText ?? editing.content : loadDraft(draftId)));
  const field = useRef<EditorView | null>(null);
  /** Pasted, dropped or picked files waiting above the box for Send; the text goes with them as a caption. */
  const [offered, setOffered] = useState<File[]>();
  /** The waiting files, or the voice message being recorded, can be opened one time. */
  const [viewOnce, setViewOnce] = useState(false);
  const canViewOnce = !conversation.isSelf && !!offered?.every((file) => viewableKind(file.type));
  const pack = useCustomEmoji();
  const [pickedEmoji, setPickedEmoji] = useState<CustomEmoji[]>(() => editing ? [] : loadDraftEmoji(draftId));
  const definitions = useMemo(() => {
    const byCode = new Map(pack.map(emoji => [emoji.shortcode, emoji]));
    for (const emoji of [...readCustomEmoji((editing ?? replyTo)?.tags ?? []), ...pickedEmoji]) byCode.set(emoji.shortcode, emoji);
    return byCode;
  }, [pack, editing, replyTo, pickedEmoji]);
  useEffect(() => {
    if (!editing && pickedEmoji.length) saveDraftEmoji(draftId, text, pickedEmoji);
  }, [draftId, editing, pickedEmoji, text]);
  const [requestingPayment, setRequestingPayment] = useState(false);
  const [sendingSats, setSendingSats] = useState(false);
  const me = useCurrentUser().user?.pubkey;
  // Sats go to one person: the other side of a private chat.
  const payee = !conversation.isGroup && !conversation.isSelf ? conversation.participants.find(pubkey => pubkey !== me) : undefined;
  const [splittingBill, setSplittingBill] = useState(false);
  const [makingPoll, setMakingPoll] = useState(false);
  const [makingList, setMakingList] = useState(false);
  const [startingGame, setStartingGame] = useState(false);
  const [pickingApp, setPickingApp] = useState(false);
  const [sharingLocation, setSharingLocation] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [pickingReply, setPickingReply] = useState(false);
  /** Send later picked before typing: the next message waits for this time. */
  const [sendAt, setSendAt] = useState<number>();
  /** Send quietly picked before typing: the next message arrives without a sound. */
  const [quiet, setQuiet] = useState(false);
  /** What a held Send button offers. */
  const [sendMenu, setSendMenu] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // @mentions (groups only): "@Name" while typing, a nostr:npub reference once sent.
  const queryClient = useQueryClient();
  const listId = useId();
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [mentionAt, setMentionAt] = useState<{ start: number; query: string }>();
  const [mentionIndex, setMentionIndex] = useState(0);
  const nameOf = (pubkey: string) =>
    displayName(pubkey, queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata);
  /** Written into the message, so never the user's own name for them. */
  const writtenName = (pubkey: string) =>
    publicName(pubkey, queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata);
  const suggestions =
    conversation.isGroup && mentionAt
      ? conversation.participants.filter((pubkey) => foldText(`${nameOf(pubkey)} ${writtenName(pubkey)}`).includes(foldText(mentionAt.query))).slice(0, MAX_SUGGESTIONS)
      : [];
  const activeSuggestion = Math.min(mentionIndex, Math.max(0, suggestions.length - 1));

  // "/" at the start of a message offers the saved replies, until Escape or until the box is empty again.
  const replies = useSavedReplies(owner);
  const [repliesClosed, setRepliesClosed] = useState(false);
  // Sending empties the box without a change event, so this looks at the text itself.
  if (repliesClosed && !text) setRepliesClosed(false);
  const [replyIndex, setReplyIndex] = useState(0);
  const savedMatches = editing || offered || repliesClosed ? [] : repliesFor(replies, text);
  const activeReply = Math.min(replyIndex, Math.max(0, savedMatches.length - 1));
  const suggesting = suggestions.length ? activeSuggestion : savedMatches.length ? activeReply : undefined;
  const pickReply = ({ text: reply }: Pick<SavedReply, 'text'>) => {
    const view = field.current;
    if (!view) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: reply }, selection: { anchor: reply.length }, annotations: isolateHistory.of('full'), scrollIntoView: true });
    focusField(view);
  };

  const ai = useAi();
  const [writing, setWriting] = useState(false);
  // An answer of the assistant to use here: after what is written already, never sent by itself.
  useEffect(() => onPutInChat(conversation.id, (answer) => {
    const view = field.current;
    if (!view) return;
    const end = view.state.doc.length;
    const insert = view.state.doc.toString().trim() ? `\n${answer}` : answer;
    view.dispatch({ changes: { from: end, insert }, selection: { anchor: end + insert.length }, annotations: isolateHistory.of('full'), scrollIntoView: true });
    focusField(view);
  }), [conversation.id]);

  // Speaking instead of typing: each sentence goes in where the caret is. Send waits for the last one.
  const dictation = useDictation((words) => {
    const view = field.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const insert = between(view.state.sliceDoc(0, from), words, view.state.sliceDoc(to));
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, annotations: isolateHistory.of('full'), userEvent: 'input.dictation', scrollIntoView: true });
  });
  const sendSpoken = useRef<boolean>(undefined);

  const trackMention = (value: string, caret: number | null) => {
    const next = caret === null ? undefined : activeMentionQuery(value, caret);
    if (next?.query !== mentionAt?.query) setMentionIndex(0);
    setMentionAt(next);
  };

  const pickMention = (pubkey: string) => {
    const view = field.current;
    if (!mentionAt || !view) return;
    const caret = view.state.selection.main.head;
    const name = writtenName(pubkey);
    // Two members with the same name get told apart by their npub.
    const taken = conversation.participants.some((other) => other !== pubkey && writtenName(other) === name);
    const label = `@${taken ? `${name} ${shortNpub(pubkey)}` : name}`;
    view.dispatch({ changes: { from: mentionAt.start, to: caret, insert: label + ' ' }, selection: { anchor: mentionAt.start + label.length + 1 } });
    setMentions((current) => [...current.filter((mention) => mention.label !== label), { label, pubkey }]);
    setMentionAt(undefined);
    focusField(view);
  };

  useEffect(() => {
    const view = field.current;
    if (!view || !(replyTo || editing || socialReply || justSent === 'private')) return;
    // An edit opens with the caret after its text, as in Telegram and WhatsApp.
    if (editing) view.dispatch({ selection: { anchor: view.state.doc.length } });
    focusField(view);
  }, [replyTo, editing, socialReply, justSent]);

  const nextTypingAt = useRef(0);
  const typingInFlight = useRef(false);
  const update = (value: string) => {
    setText(value);
    setReplyIndex(0);
    if (!editing) saveDraft(draftId, value);
    if (editing || basic || !canEncrypt || conversation.isSelf || !settings.shareTyping || !value.trim()) return;
    if (typingInFlight.current || Date.now() < nextTypingAt.current) return;
    nextTypingAt.current = Date.now() + 3000;
    typingInFlight.current = true;
    void sendTyping(conversation.id).finally(() => { typingInFlight.current = false; });
  };

  const fail = (title: string) => (error: unknown) =>
    toast({ title, description: error instanceof Error ? error.message : undefined, variant: 'destructive' });

  /** Whether a message may go now; says how long to wait when not. */
  const paced = () => {
    if (wait > 0) toast({ title: new SlowModeError(wait).message });
    return wait === 0;
  };

  const submit = (silent = quiet) => {
    if (dictation.active) {
      sendSpoken.current = silent;
      dictation.stop();
      return;
    }
    const view = field.current;
    if (!view) return;
    const raw = view.state.doc.toString();
    const value = encodeMentions(raw.trim(), mentions);
    const files = editing ? [] : offered ?? [];
    if ((!value && !files.length) || !canEncrypt || justSent === 'private') return;
    if (sendAt !== undefined && !editing && !socialReply && !files.length) {
      schedule(sendAt, silent);
      return;
    }
    if (!editing && !paced()) return;
    setText('');
    if (!editing) setQuiet(false);
    onSendStart();
    const emojis = pickedEmoji;
    const sentMentions = mentions;
    setPickedEmoji([]);
    setMentions([]);
    setMentionAt(undefined);

    if (editing) {
      const target = editing;
      onCancelEdit(true);
      // A rejected edit was never sent: bring it back to the editor.
      editMessage(target, value, emojis).catch((error: unknown) => {
        fail(t('Edit failed'))(error);
        onEditFailed?.(target, raw);
      });
      return;
    }

    saveDraft(draftId, '');
    setOffered(undefined);
    const reply = replyTo ?? undefined;
    onCancelReply();
    const content = socialReply ? `${value}\n${socialReply.uri}` : value;
    if (socialReply) clearSocialReply();
    // A rejected send never left (Basic security asks the signer first), nor does a caption
    // whose files failed: put the text back, unless something new was typed meanwhile.
    const restore = () => {
      if (socialReply) {
        restoreSocialReply(raw, emojis);
        return;
      }
      if (!raw.trim() || loadDraft(draftId).trim()) return;
      saveDraft(draftId, raw);
      if (emojis.length) saveDraftEmoji(draftId, raw, emojis);
      setText(raw);
      setMentions(sentMentions);
      setPickedEmoji(emojis);
      setQuiet(silent);
    };
    const sendCaption = () => {
      if (!content) return;
      sendText(conversation.id, content, { replyTo: files.length ? undefined : reply, quote: replyQuote, subject, topic, emojis, silent }).catch((error: unknown) => {
        fail(t('Message failed'))(error);
        restore();
      });
    };
    if (files.length) {
      // Each file is a message of its own. A file is dated when its upload ends, so the caption
      // waits for them and shows under the pictures.
      const once = viewOnce && canViewOnce;
      const albums = albumsFor(files);
      void Promise.allSettled(files.map((file) => sendFile(conversation.id, file, { replyTo: reply, quote: replyQuote, subject, topic, album: albums.get(file), viewOnce: once, silent }))).then((results) => {
        const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
        if (!failed) {
          sendCaption();
          return;
        }
        fail(t('Upload failed'))(failed.reason);
        restore();
      });
    } else sendCaption();
    focusField(field.current);
  };

  /** The files that can go out here; says why about the others. */
  const sendable = (files: File[]) => {
    if (basic) {
      toast({ title: t('Turn on enhanced security to send files in this chat.') });
      return [];
    }
    const compressing = settings.compressVideos && videoCompressionSupported();
    return files.filter((file) => {
      const video = compressing && file.type.startsWith('video/');
      if (file.size <= (video ? MAX_VIDEO_SOURCE : MAX_FILE_SIZE)) return true;
      toast({ title: t('File too large'), description: tf(video ? '{name} is over 500 MB.' : '{name} is over 100 MB.', { name: file.name }), variant: 'destructive' });
      return false;
    });
  };

  // Pasted, dropped and picked files wait above the box: none goes by mistake, and each batch
  // can have a caption. Not while editing a message, which stays text.
  const offerFiles = (files: File[]) => {
    if (editing) return;
    const ready = sendable(files);
    if (!ready.length) return;
    // Send later carries text only: files go now.
    setSendAt(undefined);
    if (!offered) setViewOnce(false);
    setOffered((current) => [...(current ?? []), ...ready]);
    if (!window.matchMedia?.('(pointer: coarse)').matches) focusField(field.current);
  };
  useImperativeHandle(ref, () => ({ focus: () => focusField(field.current), offerFiles }));

  // Voice messages: tap the mic, then send, listen first, or cancel. Sent like any other encrypted
  // file, with its shape and length so players draw it before downloading.
  const [canRecord] = useState(voiceRecordingSupported);
  const voice = useVoiceRecorder((file, info) => {
    if (!sendable([file]).length) return;
    sendFile(conversation.id, file, { replyTo: replyTo ?? undefined, quote: replyQuote, subject, topic, voice: info, viewOnce, silent: quiet }).catch(fail(t('Upload failed')));
    setQuiet(false);
    if (replyTo) onCancelReply();
  });

  // Round video messages: recorded in their own window, sent like any other encrypted file.
  const [canRecordVideo] = useState(videoNoteSupported);
  const [recordingVideo, setRecordingVideo] = useState(false);
  const sendVideoNote = ({ file, duration }: VideoNoteRecording) => {
    if (!sendable([file]).length) return;
    sendFile(conversation.id, file, { replyTo: replyTo ?? undefined, quote: replyQuote, subject, topic, videoNote: { duration }, silent: quiet }).catch(fail(t('Upload failed')));
    setQuiet(false);
    if (replyTo) onCancelReply();
  };

  const recordVoice = () => {
    setViewOnce(false);
    voice.start().catch(fail(t('Could not record')));
  };
  // Nobody answered a call, and the caller chose to leave a message.
  // With an older recording still open, it waits for that one to be sent or thrown away.
  const canRecordMail = canEncrypt && !basic && !editing && voice.phase === 'idle' && !recordingVideo;
  const recordMail = useEffectEvent(() => {
    const kind = canRecordMail ? takeCallMail(conversation.id) : undefined;
    if (kind === 'video') setRecordingVideo(true);
    else if (kind === 'voice') recordVoice();
  });
  useEffect(() => {
    // After this commit, because a development build mounts everything twice.
    const timer = window.setTimeout(recordMail);
    const stop = onCallMail(() => recordMail());
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [canRecordMail]);

  /**
   * As in Telegram: Up in an empty box edits the user's last message. While that edit is
   * unchanged, Up on its first row and Down on its last move to the user's previous or next
   * message, and Down past the newest leaves the edit for the empty box.
   */
  const stepEdit = (step: -1 | 1) => {
    const view = field.current;
    if (!view || !onEdit || !canEncrypt || offered) return false;
    const { doc, selection } = view.state;
    const caret = selection.main;
    if (!caret.empty || !onEdgeRow(view, caret.head, step)) return false;
    if (editing ? doc.toString() !== (editText ?? editing.content) : step > 0 || doc.toString().trim() || replyTo || socialReply) return false;
    const messages = conversation.messages;
    const from = editing ? messages.findIndex((message) => message.id === editing.id) : messages.length;
    if (from === -1) return false;
    for (let index = from + step; index >= 0 && index < messages.length; index += step) {
      const message = messages[index];
      if (message.pubkey !== owner || !isEditable(message, conversation, basic)) continue;
      onEdit(message);
      window.dispatchEvent(new CustomEvent(JUMP_TO_MESSAGE_EVENT, { detail: message.id }));
      return true;
    }
    if (!editing || step < 0) return false;
    setText('');
    onCancelEdit(true);
    return true;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || field.current?.composing) return;
    if (suggesting !== undefined) {
      const members = suggestions.length > 0;
      const count = members ? suggestions.length : savedMatches.length;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        (members ? setMentionIndex : setReplyIndex)((suggesting + step + count) % count);
        return;
      }
      if ((event.key === 'Enter' && !event.shiftKey && (members || !(event.ctrlKey || event.metaKey))) || event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        if (members) pickMention(suggestions[suggesting]);
        else pickReply(savedMatches[suggesting]);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (members) setMentionAt(undefined);
        else setRepliesClosed(true);
        return;
      }
    }
    if (event.key === 'Escape') {
      if (offered) setOffered(undefined);
      else if (editing) {
        setText('');
        onCancelEdit(true);
      } else if (replyTo) onCancelReply();
      else if (socialReply) clearSocialReply();
      return;
    }
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      if (stepEdit(event.key === 'ArrowUp' ? -1 : 1)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.key !== 'Enter') return;
    // Ctrl or Cmd + Enter always sends, also on a tablet with a keyboard.
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      submit();
      return;
    }
    if (event.shiftKey) return;
    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    if (settings.enterToSend && !coarse) {
      event.preventDefault();
      event.stopPropagation();
      submit();
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const data = event.clipboardData;
    const files = [...data.files];
    if (files.length === 0) return;
    // Cells from a spreadsheet or text from a document also carry a picture of themselves:
    // paste their text. A file copied in Finder or Explorer only names itself in the text.
    const names = new Set(files.map((file) => file.name));
    const text = data.getData('text/plain').trim();
    if (text && !text.split(/[\r\n]+/).every((line) => names.has(line.trim()))) return;
    event.preventDefault();
    event.stopPropagation();
    offerFiles(files);
  };

  // A GIF goes out at once, as a message of its own: its link, which Nostr apps show as a picture.
  const sendGif = (gif: Gif) => {
    if (!canEncrypt || !paced()) return;
    rememberMediaSize(gif.full.url, { width: gif.full.width, height: gif.full.height });
    const reply = replyTo ?? undefined;
    if (replyTo) onCancelReply();
    sendText(conversation.id, gif.full.url, { replyTo: reply, quote: replyQuote, subject, topic, silent: quiet }).catch(fail(t('Message failed')));
    setQuiet(false);
  };

  // A sticker is a custom emoji sent alone (NIP-30), which chats draw large.
  const sendSticker = (emoji: CustomEmoji) => {
    if (!canEncrypt || !paced()) return;
    const reply = replyTo ?? undefined;
    if (replyTo) onCancelReply();
    sendText(conversation.id, `:${emoji.shortcode}:`, { replyTo: reply, quote: replyQuote, emojis: [emoji], subject, topic, silent: quiet }).catch(fail(t('Message failed')));
    setQuiet(false);
  };

  const insertEmoji = (emoji: string, custom?: CustomEmoji) => {
    const view = field.current;
    if (!view || !canEncrypt) return;
    if (custom) setPickedEmoji(previous => [...previous.filter(item => item.shortcode !== custom.shortcode), custom]);
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: emoji }, selection: { anchor: from + emoji.length },
      annotations: isolateHistory.of('full'), userEvent: 'input.emoji', scrollIntoView: view.hasFocus,
    });
    if (!window.matchMedia('(pointer: coarse)').matches) focusField(view);
  };

  const context = editing ?? replyTo;
  const hasText = text.trim().length > 0;

  // Send later: text only, encrypted and sent by the app when the time comes.
  // From the + menu it works before typing too: the time is picked first, then Send keeps the message for it.
  const canPickLater = !!owner && canEncrypt && !editing && !socialReply && !offered && justSent !== 'private';
  const canSchedule = canPickLater && hasText;
  // Basic messages can't say it, and nothing rings for one's own.
  const canQuiet = canEncrypt && !basic && !editing && !socialReply && !conversation.isSelf && justSent !== 'private';
  const canSendQuietly = canQuiet && (hasText || !!offered);
  /** Hold Send: a menu, or straight to the time where that is the only choice. */
  const openSendOptions = () => {
    if (canSendQuietly) setSendMenu(true);
    else setScheduling(true);
  };
  const schedule = (at: number, silent = quiet) => {
    const value = encodeMentions((field.current?.state.doc.toString() ?? text).trim(), mentions);
    if (!value || !owner) return;
    putScheduledMessage(owner, {
      id: crypto.randomUUID(), conversationId: conversation.id, content: value, emojis: pickedEmoji, replyId: replyTo?.id, quote: replyTo ? replyQuote : undefined, subject, topic, at,
      silent: silent || undefined,
    });
    setSendAt(undefined);
    setQuiet(false);
    setText('');
    saveDraft(draftId, '');
    setPickedEmoji([]);
    setMentions([]);
    setMentionAt(undefined);
    if (replyTo) onCancelReply();
    toast({ title: tf('Sends {when}', { when: formatPostTime(at) }) });
  };

  const afterDictation = useEffectEvent(() => {
    if (sendSpoken.current !== undefined) submit(sendSpoken.current);
    sendSpoken.current = undefined;
  });
  useEffect(() => { if (!dictation.active) afterDictation(); }, [dictation.active]);

  // Hold Send (or right-click it) for its other ways. The click that ends a hold doesn't send.
  const pressTimer = useRef<number>(undefined);
  const pressing = useRef(false);
  const held = useRef(false);
  useEffect(() => () => window.clearTimeout(pressTimer.current), []);
  const startPress = (event: PointerEvent<HTMLButtonElement>) => {
    held.current = false;
    if (!(canSchedule || canSendQuietly) || event.button !== 0) return;
    pressing.current = true;
    window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(() => {
      held.current = true;
      openSendOptions();
    }, LONG_PRESS_MS);
  };
  const endPress = () => {
    pressing.current = false;
    window.clearTimeout(pressTimer.current);
  };

  return (
    <div ref={findChatPane} className="relative z-20 border-t bg-background/90 px-2 pt-2 pb-[max(0.5rem,var(--safe-bottom))] backdrop-blur-md md:px-4">
      <div className="relative mx-auto max-w-4xl">
        {requestingPayment && <RequestPaymentDialog conversationId={conversation.id} onClose={() => setRequestingPayment(false)} />}
        {sendingSats && payee && <SendSatsDialog conversationId={conversation.id} pubkey={payee} onClose={() => setSendingSats(false)} />}
        {splittingBill && <SplitBillDialog conversation={conversation} onClose={() => setSplittingBill(false)} />}
        {makingPoll && <ChatPollDialog conversationId={conversation.id} onClose={() => setMakingPoll(false)} />}
        {makingList && <SharedListDialog conversationId={conversation.id} onClose={() => setMakingList(false)} />}
        {pickingApp && (
          <Suspense fallback={null}>
            <MiniAppsDialog onClose={() => setPickingApp(false)}
              onShare={async (app) => { await sendText(conversation.id, miniAppInviteText(app)); }}
              onInsert={(value) => update(text.trim() ? `${text.trimEnd()} ${value}` : value)} />
          </Suspense>
        )}
        {startingGame && <Suspense fallback={null}><NewGameDialog conversation={conversation} onClose={() => setStartingGame(false)} /></Suspense>}
        {sharingLocation && <ShareLocationDialog conversationId={conversation.id}
          live={!basic && !conversation.isSelf && (!conversation.isGroup || !!conversation.group)} onClose={() => setSharingLocation(false)} />}
        {recordingVideo && <VideoNoteRecorder onSend={sendVideoNote} onClose={() => setRecordingVideo(false)} />}
        {scheduling && <ScheduleDialog title={t('Send later')} description={t('Keep nostr.buzz open, or it sends when you next open it.')}
          value={sendAt} onOpenChange={setScheduling} onChange={(at) => {
            if (at === undefined || !hasText) {
              setSendAt(at);
              if (at !== undefined) focusField(field.current);
            } else schedule(at);
          }} />}
        {owner && !editing && <ScheduledMessagesButton owner={owner} conversationId={conversation.id} />}
        {pickingReply && <Suspense fallback={null}><SavedRepliesDialog owner={owner} draft={text} onClose={() => setPickingReply(false)} onPick={(reply) => {
          insertEmoji(reply);
          focusField(field.current);
        }} /></Suspense>}
        {writing && <Suspense fallback={null}><WriteDialog draft={text} forWhat="message" onClose={() => setWriting(false)} onUse={(written) => pickReply({ text: written })} /></Suspense>}
        <MentionSuggestions id={listId} pubkeys={suggestions} activeIndex={activeSuggestion} onPick={pickMention} />
        {!suggestions.length && <SavedReplySuggestions id={listId} replies={savedMatches} activeIndex={activeReply} onPick={pickReply} />}
        {socialReply && <div className="mb-2 flex items-center gap-2" role="group" aria-label={t('Private reply')}>
          <div className="min-w-0 flex-1"><SharedPostCard reference={socialReply} /></div>
          <Button type="button" variant="ghost" size="icon" className="pointer-coarse:size-11" aria-label={t('Cancel private reply')} onClick={clearSocialReply}><X /></Button>
        </div>}
        {context && (
          <div className="mb-2 flex items-center gap-3 rounded-xl bg-muted/70 py-1.5 pe-1.5 ps-3">
            {editing ? <Pencil className="size-4 shrink-0 text-amber-600 dark:text-amber-400" /> : <Reply className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />}
            <div className="min-w-0 flex-1 border-s-2 border-amber-500 ps-2">
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                {editing ? t('Edit message') : <>{t('Reply to')} <AuthorName pubkey={context.pubkey} /></>}
              </p>
              <p className="truncate text-sm text-muted-foreground" dir="auto">
                {!editing && replyQuote ? <>“{replyQuote}”</> : <PreviewText text={messagePreview(context)} tags={context.tags} />}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              className="rounded-full pointer-coarse:size-11"
              aria-label={editing ? t('Cancel edit') : t('Cancel reply')}
              onClick={() => {
                if (editing) {
                  setText('');
                  onCancelEdit();
                } else onCancelReply();
              }}
            >
              <X />
            </Button>
          </div>
        )}

        {sendAt !== undefined && (
          <div className="mb-2 flex items-center gap-3 rounded-xl bg-muted/70 py-1.5 pe-1.5 ps-3">
            <CalendarClock className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <button type="button" className="min-w-0 flex-1 truncate rounded-md text-start text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              onClick={() => setScheduling(true)}>
              {tf('Sends {when}', { when: formatPostTime(sendAt) })}
            </button>
            <Button variant="ghost" size="icon-sm" className="rounded-full pointer-coarse:size-11" aria-label={t('Cancel send later')} onClick={() => setSendAt(undefined)}>
              <X />
            </Button>
          </div>
        )}

        {quiet && canQuiet && (
          <div className="mb-2 flex items-center gap-3 rounded-xl bg-muted/70 py-1.5 pe-1.5 ps-3">
            <BellOff aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <p className="min-w-0 flex-1 text-sm font-medium">{t('Arrives without a sound')}</p>
            <Button variant="ghost" size="icon-sm" className="rounded-full pointer-coarse:size-11" aria-label={t('Cancel send quietly')} onClick={() => setQuiet(false)}>
              <X />
            </Button>
          </div>
        )}

        {picked && canEncrypt && chatPane && createPortal(
          // It is drawn in the chat above, not in this box. iOS hangs its selection handles on the
          // box that holds the field: anything that makes that box taller, even a floating child,
          // leaves the handles behind, off the text, and the text has to be picked again.
          <div role="toolbar" aria-label={t('Text formatting')}
            className="absolute bottom-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-background p-1 shadow-md">
            {FORMAT_BUTTONS.map(({ format, label, Icon }) => (
              <Button key={format} type="button" variant="ghost" size="icon" aria-label={t(label)} title={t(label)}
                className="size-9 rounded-full text-foreground pointer-coarse:size-11"
                // The field keeps its focus and its picked text.
                onPointerDown={(event) => event.preventDefault()}
                // One choice and the buttons go, like Telegram. They come back when the picked text changes.
                onClick={() => { if (field.current) formatPicked(field.current, format); setPicked(false); }}>
                <Icon className="size-4.5" />
              </Button>
            ))}
          </div>,
          chatPane,
        )}

        {offered && (
          <PendingFiles files={offered} onRemove={(index) => setOffered((current) => {
            const rest = current?.filter((_, position) => position !== index);
            return rest?.length ? rest : undefined;
          })} onReplace={(before, after) => setOffered((current) => current?.map(file => file === before ? after : file))} />
        )}

        {(canViewOnce || (voice.phase === 'review' && !conversation.isSelf)) && <div className="mb-2 px-2"><ViewOnceToggle label on={viewOnce} onChange={setViewOnce} /></div>}

        {(dictation.active || dictation.choosing) && <Suspense fallback={null}><DictationBar dictation={dictation} className="mb-2" /></Suspense>}

        {voice.phase === 'review' && voice.review ? (
          <VoiceReviewBar recording={voice.review} onCancel={voice.cancel} onSend={voice.send} />
        ) : voice.phase !== 'idle' ? (
          <VoiceRecordingBar
            seconds={voice.seconds}
            live={voice.live}
            starting={voice.phase === 'starting'}
            onCancel={voice.cancel}
            onStop={voice.stop}
            onSend={voice.send}
            extra={!conversation.isSelf && <ViewOnceToggle on={viewOnce} onChange={setViewOnce} />}
          />
        ) : (
        <div className="flex items-end gap-1.5 md:gap-2">
          {/* One field, like a messenger: emoji on the left, attach and voice on the right, text between. */}
          <div className="flex min-w-0 flex-1 items-end rounded-3xl border bg-card shadow-sm transition-colors focus-within:border-foreground/25">
            <EmojiPicker onSelect={insertEmoji} onGif={sendGif} onSticker={editing ? undefined : sendSticker}>
              <Button variant="ghost" size="icon" className="size-11 shrink-0 rounded-full text-muted-foreground hover:bg-transparent hover:text-foreground" aria-label={t('Emoji, GIFs and stickers')} disabled={!canEncrypt}>
                <Smile className="size-6" />
              </Button>
            </EmojiPicker>

            <div className="flex min-h-11 min-w-0 flex-1 items-center py-2"
              onKeyDownCapture={onKeyDown} onPasteCapture={onPaste} onBlur={() => setMentionAt(undefined)}>
              <MessageEditor ref={field} value={text} definitions={definitions} disabled={!canEncrypt}
                group={conversation.isGroup} listId={suggesting !== undefined ? listId : undefined}
                activeId={suggesting !== undefined ? `${listId}-${suggesting}` : undefined}
                onPicked={setPicked}
                onSelect={trackMention} onChange={(value, caret) => { update(value); trackMention(value, caret); }}
                hint={canEncrypt ? (offered ? t('Add a caption') : t('Message')) : removed ? t("You're not a member") : mutedHere ? t("You can't send messages here") : t('Encryption not supported')} />
            </div>

            {/* On a phone an empty field has no room for it: it is in the + menu there. */}
            {!dictation.active && <DictationButton dictation={dictation} disabled={!canEncrypt} iconClassName="size-5.5"
              className={cn('size-11 text-muted-foreground hover:bg-transparent hover:text-foreground', !hasText && !editing && !socialReply && !conversation.isSelf && 'max-md:hidden')} />}
            {!editing && !socialReply && !conversation.isSelf && <DropdownMenu>
              <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" disabled={!canEncrypt}
                aria-label={t('Chat attachments')} className="size-11 shrink-0 rounded-full text-muted-foreground"><Plus className="size-6" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="top">
                {/* Those that send something of their own make the usual sound: not while the next message is quiet. */}
                {!basic && <DropdownMenuItem onSelect={() => fileRef.current?.click()}><Paperclip />{t('Attach photo or file')}</DropdownMenuItem>}
                {!basic && canRecordVideo && <DropdownMenuItem disabled={wait > 0} onSelect={() => setRecordingVideo(true)}><Video />{t('Video message')}</DropdownMenuItem>}
                <DropdownMenuItem disabled={wait > 0 || quiet} onSelect={() => setSharingLocation(true)}><MapPin />{t('Share location')}</DropdownMenuItem>
                {payee && <DropdownMenuItem disabled={quiet} onSelect={() => setSendingSats(true)}><Zap />{t('Send sats')}</DropdownMenuItem>}
                {!conversation.isGroup && <DropdownMenuItem disabled={quiet} onSelect={() => setRequestingPayment(true)}><CircleDollarSign />{t('Request payment')}</DropdownMenuItem>}
                {conversation.isGroup && conversation.group?.channel === undefined && <DropdownMenuItem disabled={wait > 0 || quiet} onSelect={() => setSplittingBill(true)}><ReceiptText />{t('Split bill')}</DropdownMenuItem>}
                {!basic && !conversation.isSelf && <DropdownMenuItem disabled={wait > 0 || quiet} onSelect={() => setMakingPoll(true)}><ChartBar />{t('Poll')}</DropdownMenuItem>}
                {!basic && <DropdownMenuItem disabled={wait > 0 || quiet} onSelect={() => setMakingList(true)}><ListChecks />{t('List')}</DropdownMenuItem>}
                {!conversation.isSelf && <DropdownMenuItem disabled={wait > 0 || quiet} onSelect={() => setStartingGame(true)}><Gamepad2 />{t('Play a game')}</DropdownMenuItem>}
                {!basic && <DropdownMenuItem disabled={wait > 0 || quiet} onSelect={() => setPickingApp(true)}><Puzzle />{t('Mini apps')}</DropdownMenuItem>}
                {dictation.offered && !dictation.active && <DropdownMenuItem className="md:hidden" onSelect={dictation.start}><AudioLines />{t('Dictate')}</DropdownMenuItem>}
                {ai.offered && <DropdownMenuItem onSelect={() => setWriting(true)}><Sparkles />{t('Write with the assistant')}</DropdownMenuItem>}
                {owner && <DropdownMenuItem onSelect={() => setPickingReply(true)}><MessageSquareText />{t('Saved replies')}</DropdownMenuItem>}
                {canPickLater && <DropdownMenuItem onSelect={() => setScheduling(true)}><CalendarClock />{t('Send later')}</DropdownMenuItem>}
                {canQuiet && !quiet && <DropdownMenuItem onSelect={() => setQuiet(true)}><BellOff />{t('Send quietly')}</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>}
            {!editing && !socialReply && !basic ? (
              <>
                {conversation.isSelf && !hasText && <Button variant="ghost" size="icon"
                  className="size-11 shrink-0 rounded-full text-muted-foreground hover:bg-transparent hover:text-foreground"
                  aria-label={t('New list')} disabled={!canEncrypt} onClick={() => setMakingList(true)}>
                  <ListChecks className="size-6" />
                </Button>}
                {conversation.isSelf && <Button variant="ghost" size="icon"
                  className="size-11 shrink-0 rounded-full text-muted-foreground hover:bg-transparent hover:text-foreground"
                  aria-label={t('Attach photo or file')} disabled={!canEncrypt} onClick={() => fileRef.current?.click()}>
                  <Paperclip className="size-6" />
                </Button>}
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  className="hidden"
                  tabIndex={-1}
                  onChange={(event) => {
                    offerFiles([...(event.target.files ?? [])]);
                    event.target.value = '';
                  }}
                />
                {/* A voice message goes at once: not while Send later waits for text. */}
                {canRecord && !hasText && !offered && !dictation.active && sendAt === undefined && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="pop-in size-11 shrink-0 rounded-full text-muted-foreground transition-transform hover:bg-transparent hover:text-foreground active:scale-90"
                    aria-label={t('Record voice message')}
                    disabled={!canEncrypt || wait > 0}
                    onClick={recordVoice}
                  >
                    <Mic className="size-6" />
                  </Button>
                )}
              </>
            ) : <span className="w-3 shrink-0" aria-hidden="true" />}
          </div>

          {wait > 0 && canEncrypt && !editing && sendAt === undefined ? (
            <Button type="button" variant="secondary" disabled className="size-11 shrink-0 rounded-full p-0 text-xs font-semibold tabular-nums disabled:opacity-100"
              aria-label={new SlowModeError(wait).message}>
              {formatClock(wait)}
            </Button>
          ) : hasText || dictation.active || offered || justSent || editing || socialReply || conversation.isSelf || !canEncrypt || sendAt !== undefined || quiet ? (
            <div className="relative shrink-0">
              <DropdownMenu open={sendMenu} onOpenChange={setSendMenu}>
                {/* Only says where the menu goes: a tap on Send sends. */}
                <DropdownMenuTrigger asChild><span aria-hidden="true" tabIndex={-1} className="pointer-events-none absolute inset-0" /></DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" onCloseAutoFocus={(event) => event.preventDefault()}>
                  <DropdownMenuItem onSelect={() => submit(true)}><BellOff />{t('Send quietly')}</DropdownMenuItem>
                  {canSchedule && <DropdownMenuItem onSelect={() => setScheduling(true)}><CalendarClock />{t('Send later')}</DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                type="button"
                size="icon"
                className={cn('pop-in size-11 shrink-0 rounded-full transition-transform select-none [-webkit-touch-callout:none] active:scale-90', !hasText && !offered && !dictation.partial && 'opacity-60')}
                aria-label={editing ? t('Save changes') : sendAt !== undefined ? t('Send later') : t('Send message')}
                disabled={(!hasText && !offered && !dictation.partial) || dictation.phase === 'ending' || !canEncrypt || justSent === 'private'}
                // Keep the keyboard and selection through the tap. Click handles activation,
                // including keyboard and assistive technology, once the gesture completes.
                onMouseDown={event => {
                  if (event.button === 0 && field.current?.hasFocus) event.preventDefault();
                }}
                onPointerDown={startPress}
                onPointerUp={endPress}
                onPointerLeave={endPress}
                onPointerCancel={endPress}
                onContextMenu={(event) => {
                  if (!canSchedule && !canSendQuietly) return;
                  event.preventDefault();
                  // A touch hold also lifts with a click: let it go unanswered.
                  if (pressing.current) held.current = true;
                  endPress();
                  openSendOptions();
                }}
                onClick={() => {
                  if (held.current) {
                    held.current = false;
                    return;
                  }
                  submit();
                }}
              >
                {editing ? <Check className="size-5" /> : sendAt !== undefined ? <CalendarClock className="size-5" /> : <SendHorizontal className="size-5" />}
              </Button>
            </div>
          ) : (
            <BuzzButton
              conversationId={conversation.id}
              variant="icon"
              className="size-11 bg-primary text-primary-foreground hover:bg-primary/90"
              replyTo={editing ? null : replyTo}
              onReplySent={onCancelReply}
            />
          )}
        </div>
        )}
      </div>
    </div>
  );
}

/** Focus the message field; on iPhone without the page jumping as the keyboard opens. */
const FORMAT_BUTTONS: readonly { format: TextFormat; label: string; Icon: LucideIcon }[] = [
  { format: 'bold', label: 'Bold', Icon: Bold },
  { format: 'italic', label: 'Italic', Icon: Italic },
  { format: 'strike', label: 'Strikethrough', Icon: Strikethrough },
  { format: 'spoiler', label: 'Hidden text', Icon: EyeOff },
  { format: 'code', label: 'Code', Icon: Code },
];

function focusField(view: EditorView | null | undefined) {
  if (view) focusKeyboardAnchor(view.contentDOM, () => view.focus());
}

/** Photos sent together go out as albums of up to ten; a lone photo and other files stay single. */
/** In a channel only admins post; everyone else gets a mute switch where the message box would be. */
function ChannelFooter({ conversationId }: { conversationId: string }) {
  const { isMuted, toggleMute } = useDM();
  const [muteOpen, setMuteOpen] = useState(false);
  const muted = isMuted(conversationId);
  return (
    <div className="relative z-20 border-t bg-background/90 px-2 pt-2 pb-[max(0.5rem,var(--safe-bottom))] backdrop-blur-md md:px-4">
      <div className="mx-auto flex max-w-4xl flex-col items-center gap-1">
        <Button variant="ghost" className="h-11 w-full max-w-sm rounded-full font-semibold text-amber-700 dark:text-amber-400"
          onClick={() => (muted ? toggleMute(conversationId) : setMuteOpen(true))}>
          {muted ? <Bell /> : <BellOff />} {muted ? t('Unmute') : t('Mute')}
        </Button>
        <p className="text-xs text-muted-foreground">{t('Only admins post')}</p>
      </div>
      <MuteDialog conversationId={conversationId} open={muteOpen} onOpenChange={setMuteOpen} />
    </div>
  );
}

/** Whether the caret is on the box's first row (step -1) or last row (step 1), where Up or Down would leave the text. */
function onEdgeRow(view: EditorView, head: number, step: -1 | 1) {
  const here = view.coordsAtPos(head);
  const edge = view.coordsAtPos(step < 0 ? 0 : view.state.doc.length);
  if (here && edge) return Math.abs(here.top - edge.top) < 2;
  const line = view.state.doc.lineAt(head).number;
  return step < 0 ? line === 1 : line === view.state.doc.lines;
}

function albumsFor(files: File[]): Map<File, string> {
  const albums = new Map<File, string>();
  const photos = files.filter(isPreviewable);
  for (let start = 0; start < photos.length; start += ALBUM_MAX) {
    const chunk = photos.slice(start, start + ALBUM_MAX);
    if (chunk.length < 2) break;
    const id = newAlbumId();
    for (const photo of chunk) albums.set(photo, id);
  }
  return albums;
}

/** A picture that can be shown safely from memory (not SVG and the like). */
function isPreviewable(file: File): boolean {
  return safeMediaType(file.type, 'image') !== 'application/octet-stream';
}

/** Shows a picked picture from memory, and lets go of it when it goes away. */
function LocalPicture({ file, className }: { file: File; className?: string }) {
  const attach = useCallback((element: HTMLImageElement | null) => {
    if (!element) return;
    const url = URL.createObjectURL(file);
    element.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <img ref={attach} alt={file.name} draggable={false} className={className} />;
}

/** Pasted, dropped or picked files above the box, each with its own remove button, until Send. */
function PendingFiles({ files, onRemove, onReplace }: { files: File[]; onRemove: (index: number) => void; onReplace: (before: File, after: File) => void }) {
  const single = files.length === 1;
  const [editing, setEditing] = useState<File>();
  return (
    <>
    <ScrollArea asChild axis="x">
      <ul aria-label={t('Files to send')} className="mb-1 flex gap-2 px-2 pt-2 pb-1">
        {files.map((file, index) => (
          <li key={`${index}-${file.name}-${file.size}`} className="relative shrink-0">
            {isPreviewable(file) ? (
              <LocalPicture file={file} className={cn('rounded-xl border bg-muted object-cover', single ? 'h-32 w-auto max-w-60' : 'size-20')} />
            ) : (
              <div className="flex h-20 w-48 items-center gap-2.5 rounded-xl border bg-muted px-3">
                <FileIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 text-start">
                  <p className="truncate text-sm font-medium" dir="auto">{file.name}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">{formatBytes(file.size)}</p>
                </div>
              </div>
            )}
            {editableMedia(file) && (
              <button type="button" onClick={() => setEditing(file)} aria-label={tf('Edit {name}', { name: file.name })} title={t('Edit')}
                className="absolute start-1.5 bottom-1.5 grid size-8 place-items-center rounded-full bg-black/60 text-white before:absolute before:-inset-1.5 before:content-[''] hover:bg-black/75 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
                <Pencil className="size-4" />
              </button>
            )}
            <button type="button" onClick={() => onRemove(index)} aria-label={tf('Remove {name}', { name: file.name })}
              className="absolute -end-1.5 -top-1.5 grid size-6 place-items-center rounded-full bg-foreground text-background shadow-sm ring-2 ring-background before:absolute before:-inset-2.5 before:content-[''] focus-visible:ring-ring focus-visible:outline-none">
              <X className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </ScrollArea>
    {editing && (
      <Suspense fallback={null}>
        <MediaEditor file={editing} onDone={(file) => onReplace(editing, file)} onClose={() => setEditing(undefined)} />
      </Suspense>
    )}
    </>
  );
}
