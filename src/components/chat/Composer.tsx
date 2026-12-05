import { isolateHistory } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import type { NostrMetadata } from '@nostrify/nostrify';
import { useNostrLogin } from '@nostrify/react/login';
import { useQueryClient } from '@tanstack/react-query';
import { Check, CircleDollarSign, Mic, Paperclip, Pencil, Plus, Reply, SendHorizontal, Smile, Trash2, X } from 'lucide-react';
import { type ClipboardEvent, type KeyboardEvent, type Ref, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';

import { BuzzButton } from '@/components/chat/BuzzButton';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { MentionSuggestions, PreviewText } from '@/components/chat/MentionSuggestions';
import { RequestPaymentDialog } from '@/components/chat/RequestPaymentDialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { MessageEditor } from '@/components/chat/MessageEditor';
import { SharedPostCard } from '@/components/chat/SharedPostCard';
import { AuthorName } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCustomEmoji } from '@/hooks/useCustomEmoji';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { MAX_VOICE_SECONDS, useVoiceRecorder, voiceRecordingSupported } from '@/hooks/useVoiceRecorder';
import { readCustomEmoji, type CustomEmoji } from '@/lib/customEmoji';
import { messagePreview } from '@/lib/dm/conversation';
import { loadDraft, loadDraftEmoji, privateReplyDraftId, saveDraft, saveDraftEmoji, setSocialReplyDraft, useSocialReplyDraft } from '@/lib/drafts';
import type { ChatMessage, Conversation } from '@/lib/dm/types';
import { displayName, shortNpub } from '@/lib/format';
import { activeMentionQuery, encodeMentions, type Mention } from '@/lib/mentions';
import { foldText } from '@/lib/search';
import { chatReference, type ChatReference } from '@/lib/social/chatReference';
import { cn } from '@/lib/utils';

import { t, tf } from '@/lib/i18n';
const MAX_SUGGESTIONS = 6;

const MAX_FILE_SIZE = 100 * 1024 * 1024;
interface ComposerProps {
  ref?: Ref<{ focus(): void }>;
  conversation: Conversation;
  replyTo: ChatMessage | null;
  editing: ChatMessage | null;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  /** Group name to attach until the room has one. */
  subject?: string;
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
  const draftId = socialReply ? privateReplyDraftId(owner, recipient) : recipient;
  // The editor remounts when a private reply returns to the ordinary draft. Keep
  // the send-button guard across that transition so a double tap cannot send it.
  const [justSent, setJustSent] = useState<'message' | 'private'>();
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const onSendStart = () => {
    setJustSent(socialReply ? 'private' : 'message');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setJustSent(undefined), 700);
  };
  return <ChatComposer key={`${owner}:${draftId}:${socialReply?.uri ?? ''}`} {...props}
    draftId={draftId} socialReply={socialReply} clearSocialReply={() => setSocialReplyDraft(owner, recipient, '')}
    justSent={justSent} onSendStart={onSendStart} />;
}

function ChatComposer({ ref, conversation, replyTo, editing, onCancelReply, onCancelEdit, subject, draftId, socialReply, clearSocialReply, justSent, onSendStart }: ComposerProps & {
  draftId: string;
  socialReply?: ChatReference;
  clearSocialReply: () => void;
  justSent?: 'message' | 'private';
  onSendStart: () => void;
}) {
  const { sendTyping, sendText, sendFile, editMessage, canEncrypt: signerCanEncrypt, canSendBasic, usesBasicSecurity } = useDM();
  const removed = !!conversation.group?.removed;
  const mutedHere = !!conversation.group?.isMuted;
  const basic = usesBasicSecurity(conversation.id);
  const canEncrypt = (basic ? canSendBasic : signerCanEncrypt) && !removed && !mutedHere;
  const { settings } = useChatSettings();
  const { toast } = useToast();
  const [text, setText] = useState(() => editing?.content ?? loadDraft(draftId));
  const field = useRef<EditorView | null>(null);
  useImperativeHandle(ref, () => ({ focus: () => field.current?.focus() }), []);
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
  const fileRef = useRef<HTMLInputElement>(null);

  // @mentions (groups only): "@Name" while typing, a nostr:npub reference once sent.
  const queryClient = useQueryClient();
  const listId = useId();
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [mentionAt, setMentionAt] = useState<{ start: number; query: string }>();
  const [mentionIndex, setMentionIndex] = useState(0);
  const nameOf = (pubkey: string) =>
    displayName(pubkey, queryClient.getQueryData<{ metadata?: NostrMetadata }>(['nostr', 'author', pubkey])?.metadata);
  const suggestions =
    conversation.isGroup && mentionAt
      ? conversation.participants.filter((pubkey) => foldText(nameOf(pubkey)).includes(foldText(mentionAt.query))).slice(0, MAX_SUGGESTIONS)
      : [];
  const activeSuggestion = Math.min(mentionIndex, Math.max(0, suggestions.length - 1));

  const trackMention = (value: string, caret: number | null) => {
    const next = caret === null ? undefined : activeMentionQuery(value, caret);
    if (next?.query !== mentionAt?.query) setMentionIndex(0);
    setMentionAt(next);
  };

  const pickMention = (pubkey: string) => {
    const view = field.current;
    if (!mentionAt || !view) return;
    const caret = view.state.selection.main.head;
    const name = nameOf(pubkey);
    // Two members with the same name get told apart by their npub.
    const taken = conversation.participants.some((other) => other !== pubkey && nameOf(other) === name);
    const label = `@${taken ? `${name} ${shortNpub(pubkey)}` : name}`;
    view.dispatch({ changes: { from: mentionAt.start, to: caret, insert: label + ' ' }, selection: { anchor: mentionAt.start + label.length + 1 } });
    setMentions((current) => [...current.filter((mention) => mention.label !== label), { label, pubkey }]);
    setMentionAt(undefined);
    view.focus();
  };

  useEffect(() => {
    if (replyTo || editing || socialReply || justSent === 'private') field.current?.focus();
  }, [replyTo, editing, socialReply, justSent]);

  const nextTypingAt = useRef(0);
  const typingInFlight = useRef(false);
  const update = (value: string) => {
    setText(value);
    if (!editing) saveDraft(draftId, value);
    if (editing || basic || !canEncrypt || conversation.isSelf || conversation.isGroup || !settings.shareTyping || !value.trim()) return;
    if (typingInFlight.current || Date.now() < nextTypingAt.current) return;
    nextTypingAt.current = Date.now() + 3000;
    typingInFlight.current = true;
    void sendTyping(conversation.id).finally(() => { typingInFlight.current = false; });
  };

  const fail = (title: string) => (error: unknown) =>
    toast({ title, description: error instanceof Error ? error.message : undefined, variant: 'destructive' });

  const submit = () => {
    const view = field.current;
    if (!view) return;
    const value = encodeMentions(view.state.doc.toString().trim(), mentions);
    if (!value || !canEncrypt || justSent === 'private') return;
    setText('');
    onSendStart();
    const emojis = pickedEmoji;
    setPickedEmoji([]);
    setMentions([]);
    setMentionAt(undefined);

    if (editing) {
      onCancelEdit();
      editMessage(editing, value, emojis).catch(fail(t('Edit failed')));
      return;
    }

    saveDraft(draftId, '');
    const reply = replyTo ?? undefined;
    onCancelReply();
    const content = socialReply ? `${value}\n${socialReply.uri}` : value;
    if (socialReply) clearSocialReply();
    sendText(conversation.id, content, { replyTo: reply, subject, emojis }).catch(fail(t('Message failed')));
    field.current?.focus();
  };

  const sendFiles = (files: File[]) => {
    if (basic) {
      toast({ title: t('Turn on enhanced security to send files in this chat.') });
      return;
    }
    for (const file of files) {
      if (file.size > MAX_FILE_SIZE) {
        toast({ title: t('File too large'), description: tf('{name} is over 100 MB.', { name: file.name }), variant: 'destructive' });
        continue;
      }
      sendFile(conversation.id, file, { replyTo: replyTo ?? undefined, subject }).catch(fail(t('Upload failed')));
    }
    if (replyTo) onCancelReply();
  };

  // Voice messages: tap the mic, then send or cancel. Sent like any other encrypted file.
  const [canRecord] = useState(voiceRecordingSupported);
  const voice = useVoiceRecorder((file) => sendFiles([file]));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || field.current?.composing) return;
    if (suggestions.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setMentionIndex((activeSuggestion + step + suggestions.length) % suggestions.length);
        return;
      }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        pickMention(suggestions[activeSuggestion]);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setMentionAt(undefined);
        return;
      }
    }
    if (event.key === 'Escape') {
      if (editing) {
        setText('');
        onCancelEdit();
      } else if (replyTo) onCancelReply();
      else if (socialReply) clearSocialReply();
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey) return;
    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    if (settings.enterToSend && !coarse) {
      event.preventDefault();
      event.stopPropagation();
      submit();
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const files = [...event.clipboardData.files];
    if (files.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      sendFiles(files);
    }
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
    if (!window.matchMedia('(pointer: coarse)').matches) view.focus();
  };

  const context = editing ?? replyTo;
  const hasText = text.trim().length > 0;

  return (
    <div className="border-t bg-background/90 px-2 pt-2 pb-[max(0.5rem,var(--safe-bottom))] backdrop-blur-md md:px-4">
      <div className="mx-auto max-w-4xl">
        {requestingPayment && <RequestPaymentDialog conversationId={conversation.id} onClose={() => setRequestingPayment(false)} />}
        <MentionSuggestions id={listId} pubkeys={suggestions} activeIndex={activeSuggestion} onPick={pickMention} />
        {socialReply && <div className="mb-2 flex items-center gap-2" role="group" aria-label={t('Private reply')}>
          <div className="min-w-0 flex-1"><SharedPostCard reference={socialReply} /></div>
          <Button type="button" variant="ghost" size="icon" aria-label={t('Cancel private reply')} onClick={clearSocialReply}><X /></Button>
        </div>}
        {context && (
          <div className="mb-2 flex items-center gap-3 rounded-xl bg-muted/70 py-1.5 pe-1.5 ps-3">
            {editing ? <Pencil className="size-4 shrink-0 text-amber-600 dark:text-amber-400" /> : <Reply className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />}
            <div className="min-w-0 flex-1 border-s-2 border-amber-500 ps-2">
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                {editing ? t('Edit message') : <>{t('Reply to')} <AuthorName pubkey={context.pubkey} /></>}
              </p>
              <p className="truncate text-sm text-muted-foreground" dir="auto">
                <PreviewText text={messagePreview(context)} tags={context.tags} />
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              className="rounded-full"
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

        {voice.phase !== 'idle' ? (
          <VoiceRecordingBar
            seconds={voice.seconds}
            starting={voice.phase === 'starting'}
            onCancel={voice.cancel}
            onSend={voice.send}
          />
        ) : (
        <div className="flex items-end gap-1.5 md:gap-2">
          {/* One field, like a messenger: emoji on the left, attach and voice on the right, text between. */}
          <div className="flex min-w-0 flex-1 items-end rounded-3xl border bg-card shadow-sm transition-colors focus-within:border-foreground/25">
            <EmojiPicker onSelect={insertEmoji}>
              <Button variant="ghost" size="icon" className="size-11 shrink-0 rounded-full text-muted-foreground hover:bg-transparent hover:text-foreground" aria-label={t('Insert emoji')} disabled={!canEncrypt}>
                <Smile className="size-6" />
              </Button>
            </EmojiPicker>

            <div className="flex min-h-11 min-w-0 flex-1 items-center py-2"
              onKeyDownCapture={onKeyDown} onPasteCapture={onPaste} onBlur={() => setMentionAt(undefined)}>
              <MessageEditor ref={field} value={text} definitions={definitions} disabled={!canEncrypt}
                group={conversation.isGroup} listId={suggestions.length ? listId : undefined}
                activeId={suggestions.length ? `${listId}-${activeSuggestion}` : undefined}
                onSelect={trackMention} onChange={(value, caret) => { update(value); trackMention(value, caret); }}
                hint={canEncrypt ? t('Message') : removed ? t("You're not a member") : mutedHere ? t("You can't send messages here") : t('Encryption not supported')} />
            </div>

            {!editing && !socialReply && !conversation.isSelf && !conversation.isGroup && <DropdownMenu>
              <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" disabled={!canEncrypt}
                aria-label={t('Chat attachments')} className="size-11 shrink-0 rounded-full text-muted-foreground"><Plus className="size-6" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="top">
                {!basic && <DropdownMenuItem onSelect={() => fileRef.current?.click()}><Paperclip />{t('Attach photo or file')}</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => setRequestingPayment(true)}><CircleDollarSign />{t('Request payment')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>}
            {!editing && !socialReply && !basic ? (
              <>
                {(conversation.isSelf || conversation.isGroup) && <Button variant="ghost" size="icon"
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
                    sendFiles([...(event.target.files ?? [])]);
                    event.target.value = '';
                  }}
                />
                {canRecord && !hasText && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0 rounded-full text-muted-foreground hover:bg-transparent hover:text-foreground"
                    aria-label={t('Record voice message')}
                    disabled={!canEncrypt}
                    onClick={() => voice.start().catch(fail(t('Could not record')))}
                  >
                    <Mic className="size-6" />
                  </Button>
                )}
              </>
            ) : <span className="w-3 shrink-0" aria-hidden="true" />}
          </div>

          {hasText || justSent || editing || socialReply || conversation.isSelf || !canEncrypt ? (
            <Button
              type="button"
              size="icon"
              className={cn('size-11 shrink-0 rounded-full transition-transform active:scale-95', !hasText && 'opacity-60')}
              aria-label={editing ? t('Save changes') : t('Send message')}
              disabled={!hasText || !canEncrypt || justSent === 'private'}
              // Keep the keyboard and selection through the tap. Click handles activation,
              // including keyboard and assistive technology, once the gesture completes.
              onMouseDown={event => {
                if (event.button === 0 && field.current?.hasFocus) event.preventDefault();
              }}
              onClick={submit}
            >
              {editing ? <Check className="size-5" /> : <SendHorizontal className="size-5" />}
            </Button>
          ) : (
            <BuzzButton conversationId={conversation.id} variant="icon" className="size-11 bg-primary text-primary-foreground hover:bg-primary/90" />
          )}
        </div>
        )}
      </div>
    </div>
  );
}

function VoiceRecordingBar({
  seconds,
  starting,
  onCancel,
  onSend,
}: {
  seconds: number;
  starting: boolean;
  onCancel: () => void;
  onSend: () => void;
}) {
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const nearLimit = MAX_VOICE_SECONDS - seconds <= 15;
  return (
    <div className="flex items-center gap-1 md:gap-1.5">
      <Button variant="ghost" size="icon" className="size-11 shrink-0 rounded-full text-destructive hover:text-destructive" aria-label={t('Cancel recording')} onClick={onCancel}>
        <Trash2 className="size-5" />
      </Button>
      <div role="status" aria-live="polite" className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-3xl border bg-card px-4 shadow-sm">
        <span className="size-2.5 shrink-0 rounded-full bg-red-500 motion-safe:animate-pulse" aria-hidden="true" />
        <span className={cn('font-medium tabular-nums', nearLimit && 'text-destructive')}>{time}</span>
        <span className="truncate text-sm text-muted-foreground">{starting ? t('Starting…') : t('Recording')}</span>
      </div>
      <Button size="icon" className="size-11 shrink-0 rounded-full" aria-label={t('Send voice message')} disabled={starting} onClick={onSend}>
        <SendHorizontal className="size-5" />
      </Button>
    </div>
  );
}
