import { useOnline } from '@/lib/install';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Bell, BellOff, BellRing, CircleCheck, Clock, Copy, Forward, KeyRound, Languages, Link2, Loader2, MoreHorizontal, Pencil, Pin, PinOff, Reply, RotateCw, SmilePlus, Sparkles, Star, StarOff, TextSelect, Timer, Trash2, Users, X } from 'lucide-react';
import { type ComponentType, type ReactNode, type Ref, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';

import { ProfileLink } from '@/components/ProfileLink';
import { canForwardMessage, isSelectable, unsent, useMessageSelection } from '@/components/chat/selectionContext';

import { RelativeTime } from '@/components/RelativeTime';
import { BeeMark } from '@/components/brand/Brand';
import { EffectMark } from '@/components/buzz/EffectMark';
import { CustomEmojiText } from '@/components/CustomEmoji';
import { EmojiReactionButton } from '@/components/EmojiReactionButton';
import { EmojiPicker } from '@/components/chat/EmojiPicker';
import { DeliveryIcon } from '@/components/chat/ChatListItem';
import { EncryptedFile } from '@/components/chat/EncryptedFile';
import { DeleteMessagesDialog } from '@/components/chat/DeleteMessagesDialog';
import { ForwardDialog } from '@/components/chat/ForwardDialog';
import { SelectTextDialog } from '@/components/chat/SelectTextDialog';
import { PreviewText } from '@/components/chat/MentionSuggestions';
import { LiveLocationCard } from '@/components/chat/LiveLocationCard';
import { MessageText } from '@/components/chat/MessageText';
import { BillSplitCard } from '@/components/chat/BillSplitCard';
import { SharedListCard } from '@/components/chat/SharedListCard';
import { BigEmoji } from '@/components/chat/BigEmoji';
import { ChatPollCard } from '@/components/chat/ChatPollCard';
import { ChatPaymentCard } from '@/components/chat/ChatPaymentCard';
import { SharedPostCard } from '@/components/chat/SharedPostCard';
import { parseBillSplit, parseSplitUpdate } from '@/lib/dm/billSplit';
import { listPlainText } from '@/lib/dm/sharedList';
import { isPollKey, parseChatPoll, pollPlainText } from '@/lib/dm/chatPoll';
import { Skeleton } from '@/components/ui/skeleton';
import { GroupCallCard } from '@/components/chat/GroupCallCard';
import { parseGroupCall } from '@/lib/calls/groupCallMessage';
import { MiniAppCard } from '@/components/chat/MiniAppCard';
import { parseMiniAppInvite } from '@/lib/miniapps';
import { parseGameInvite } from '@/lib/games/combs';
import { isEditable } from '@/lib/dm/editable';
import { chatInvoice, chatReceipt } from '@/lib/dm/paymentRequest';
import { RemindMeDialog } from '@/components/RemindMeDialog';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { FollowButton } from '@/components/social/FollowButton';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAi } from '@/hooks/useAi';
import { openAssistant } from '@/lib/ai/assistant';
import { chatSubject } from '@/lib/ai/chatSubject';
import { useCalls } from '@/hooks/useCalls';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useDM } from '@/hooks/useDM';
import { useQuickReactions } from '@/hooks/useQuickReactions';
import { useSwipe } from '@/hooks/useSwipe';
import { useTranslator } from '@/hooks/useTranslator';
import { useToast } from '@/hooks/useToast';
import { CallRowText, UnlessMerged } from '@/components/chat/CallRowText';
import { callIdOf, isCallOffer, isVideoCall } from '@/lib/calls/protocol';
import { type CustomEmoji, emojiTagsForText } from '@/lib/customEmoji';
import { MAX_QUICK, reactionKey } from '@/lib/social/quickReactions';
import { flashQuote } from '@/components/chat/quoteFlash';
import { chatPath } from '@/lib/chatPath';
import { type ChatEffect, chatEffect, conversationRoute, type EffectName, getReplyQuote, getTagValue, isBuzz, isVideoNote, messagePreview, quoteOf } from '@/lib/dm/conversation';
import { recoveryNote } from '@/lib/dm/recoveryNote';
import { isInviteAnswer } from '@/lib/dm/inviteAnswer';
import { expirationOf, isTimerMessage, timerLabel, timerSeconds } from '@/lib/dm/disappearing';
import { languageName, translateOnDevice, webTranslateUrl } from '@/lib/translate';
import { isGroupInvite, isGroupJoin, parseInvite } from '@/lib/groups/groups';
import { resendsByItself } from '@/lib/dm/outbox';
import { nowSeconds } from '@/lib/dm/nip17';
import { type ChatMessage, type Conversation, DM_KIND, type ReactionGroup } from '@/lib/dm/types';
import { importedFrom } from '@/lib/move/imported';
import { liveUntil } from '@/lib/dm/liveLocation';
import { isAwayMessage } from '@/lib/dm/away';
import { isSilentMessage } from '@/lib/dm/silent';
import { isViewOnce } from '@/lib/dm/viewOnce';
import { isEmojiOnly, isSingleEmoji, isSticker } from '@/lib/emojiLayout';
import { hapticTick } from '@/lib/haptics';
import { mediaLayoutOf, stripFormatting, tokenize, type UrlPart } from '@/lib/messageParts';
import { cn } from '@/lib/utils';

import { watchTimeLeft } from '@/lib/relativeTime';
import { t, tf } from '@/lib/i18n';
import { openOutside } from '@/lib/outsideLink';
import { useReminder } from '@/lib/reminders';
import { formatPostTime } from '@/lib/social/postQueue';
import { lazy } from '@/lib/lazy';

const GameCard = lazy(() => import('@/components/chat/GameCard').then((module) => ({ default: module.GameCard })));

/** The first choices of a message's menu: the account's own row. */
function QuickReactionItems({ Item, react }: { Item: ComponentType<{ onSelect?: (event: Event) => void; 'aria-label'?: string; className?: string; children?: ReactNode }>; react: (emoji: string, custom?: CustomEmoji) => void }) {
  const { reactions } = useQuickReactions();
  return reactions.slice(0, MAX_QUICK).map((reaction) => (
    <Item key={reactionKey(reaction)} onSelect={() => react(reaction.emoji, reaction.custom)} aria-label={tf('React with {emoji}', { emoji: reaction.emoji })}
      className="size-9 justify-center rounded-full p-0 text-2xl leading-none [--custom-emoji-size:1.5rem]">
      {reaction.custom ? <CustomEmojiText text={reaction.emoji} tags={emojiTagsForText(reaction.emoji, [reaction.custom])} /> : reaction.emoji}
    </Item>
  ));
}

/** Horizontal travel beyond the gesture dead zone needed to quote a message. */
const REPLY_SWIPE = 56;

function CenteredEvent({ message, children, delivery }: {
  message: ChatMessage;
  children: ReactNode;
  delivery?: ReactNode;
}) {
  return (
    <div id={`msg-${message.id}`} className="relative flex justify-center px-4 py-2">
      <div data-bubble="" className="grid min-w-0 max-w-full gap-1 select-none [-webkit-touch-callout:none]"
        onContextMenu={event => event.preventDefault()}>
        {children}
        <div className="ms-auto flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
          <RelativeTime seconds={message.created_at} clock />
          {delivery}
        </div>
      </div>
    </div>
  );
}

interface MessageBubbleProps {
  message: ChatMessage;
  viewer: string;
  mine: boolean;
  conversation: Conversation;
  /** First message of a run from the same author. */
  first: boolean;
  /** Last message of a run from the same author. */
  last: boolean;
  replyTarget?: ChatMessage;
  reactions?: ReactionGroup[];
  edited: boolean;
  onReply: (message: ChatMessage, quote?: string) => void;
  onEdit: (message: ChatMessage) => void;
  onJump: (id: string) => void;
  /** A photo drawn as one cell of its album's grid: the photo, its own menu and its state. */
  tile?: boolean;
}

interface MenuKit {
  Item: ComponentType<{
    onSelect?: (event: Event) => void;
    className?: string;
    variant?: 'default' | 'destructive';
    'aria-label'?: string;
    children?: ReactNode;
  }>;
  Separator: ComponentType<{ className?: string }>;
}

const CONTEXT_KIT: MenuKit = { Item: ContextMenuItem, Separator: ContextMenuSeparator };
const DROPDOWN_KIT: MenuKit = { Item: DropdownMenuItem, Separator: DropdownMenuSeparator };

/** "More" turns the same menu into the rarer rows, with a way back: a second menu beside it has no room on a phone. */
function MenuPages({ kit: { Item, Separator }, more, children }: { kit: MenuKit; more?: ReactNode; children: ReactNode }) {
  const rows = useRef<HTMLDivElement>(null);
  const turned = useRef(false);
  const [page, setPage] = useState<{ more: boolean; width?: number }>({ more: false });
  useEffect(() => {
    if (!turned.current) return;
    const items = rows.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    items?.[page.more ? 0 : items.length - 1]?.focus({ preventScroll: true });
  }, [page]);
  const turn = (event: Event, open: boolean) => {
    event.preventDefault();
    turned.current = true;
    setPage({ more: open, width: rows.current?.offsetWidth });
  };
  return (
    <div ref={rows} role="none" style={{ minWidth: page.width }}>
      {page.more ? (
        <>
          <Item onSelect={(event) => turn(event, false)}><ChevronLeft /> {t('Back')}</Item>
          <Separator />
          {more}
        </>
      ) : (
        <>
          {children}
          {more && <Item onSelect={(event) => turn(event, true)}><MoreHorizontal /> {t('More')} <ChevronRight className="ms-auto" /></Item>}
        </>
      )}
    </div>
  );
}

/** Each effect's chat line colors. */
const EFFECT_LOOK: Record<EffectName, string> = {
  bomb: 'border-orange-300/80 bg-orange-50 text-orange-950 dark:border-orange-400/30 dark:bg-orange-500/15 dark:text-orange-100',
  fireworks: 'border-violet-300/80 bg-violet-50 text-violet-950 dark:border-violet-400/30 dark:bg-violet-500/15 dark:text-violet-100',
  hearts: 'border-rose-300/80 bg-rose-50 text-rose-950 dark:border-rose-400/30 dark:bg-rose-500/15 dark:text-rose-100',
  rain: 'border-sky-300/80 bg-sky-50 text-sky-950 dark:border-sky-400/30 dark:bg-sky-500/15 dark:text-sky-100',
};

/** What the chat says about an effect: sent by me, or by `{name}`. */
function effectWords(effect: ChatEffect): { mine: string; theirs: string } {
  switch (effect.name) {
    case 'bomb':
      return { mine: t('You dropped a bomb 💣'), theirs: t('{name} dropped a bomb 💣') };
    case 'fireworks':
      return { mine: t('You sent fireworks'), theirs: t('{name} sent fireworks') };
    case 'hearts':
      return { mine: t('You sent love'), theirs: t('{name} sent you love') };
    case 'rain': {
      const emoji = effect.emoji ?? '';
      return { mine: t('You made it rain {emoji}').replace('{emoji}', () => emoji), theirs: t('{name} made it rain {emoji}').replace('{emoji}', () => emoji) };
    }
  }
}

/** A message in words for its reminder: its text, or what it is (a photo, a call) in the app's language. */
function reminderText(message: ChatMessage): string {
  const preview = messagePreview(message);
  return preview === message.content.replace(/\s+/g, ' ').trim() ? preview : t(preview);
}

/** The text picked inside one bubble, when the whole selection sits in it. */
function pickedIn(bubble: HTMLElement | null): string {
  const selection = window.getSelection();
  if (!bubble || !selection || selection.isCollapsed) return '';
  if (!bubble.contains(selection.anchorNode) || !bubble.contains(selection.focusNode)) return '';
  return selection.toString().trim();
}

export function MessageBubble(props: MessageBubbleProps) {
  const { message, mine, conversation, first, last, replyTarget, reactions: allReactions, edited, onReply, onEdit, onJump, tile = false } = props;
  const { toggleReaction, retryMessage, discardMessage, setGroupPinned, isStarred, toggleStar, pinnedMessageAt, toggleMessagePin, usesBasicSecurity } = useDM();
  const { settings } = useChatSettings();
  const starred = isStarred(message.id);
  const online = useOnline();
  // A view once message always ends some day: only a chat's own timer is worth showing.
  const expiresAt = isViewOnce(message) && !conversation.disappearAfter ? undefined : expirationOf(message);
  const { toast } = useToast();
  const ai = useAi();
  const client = useQueryClient();
  const calls = useCalls();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reactionPickerOpen, setReactionPickerOpen] = useState(false);
  const openPickerAfterMenu = useRef(false);
  const actionsButton = useRef<HTMLButtonElement>(null);
  const contextTrigger = useRef<HTMLDivElement>(null);
  // Part of the text picked with the mouse: Copy takes that part, like Telegram.
  const [pickedText, setPickedText] = useState('');
  const quote = message.kind === DM_KIND.chat && message.protocol !== 'nip04' ? quoteOf(message, pickedText) : undefined;
  const replyQuote = replyTarget && getReplyQuote(message, replyTarget);
  const pickedBefore = useRef('');
  const notePicked = (open: boolean) => {
    if (open) setPickedText(pickedBefore.current);
  };
  // The button beside the bubble leaves the pick as it is, so it is read as the menu opens.
  const notePickedNow = (open: boolean) => {
    if (open) setPickedText(pickedIn(contextTrigger.current));
  };
  const pickerReturnFocus = useRef<HTMLElement | null>(null);

  const basic = usesBasicSecurity(conversation.id);
  const imported = importedFrom(message);
  const canUseEnhancedActions = !basic && !imported && message.protocol === 'nip17';
  const privateText = !conversation.isGroup && !conversation.isSelf && (message.kind === DM_KIND.chat || message.kind === DM_KIND.legacy);
  const invoice = useMemo(() => privateText ? chatInvoice(message.content) : undefined, [privateText, message.content]);
  const groupText = conversation.isGroup && message.kind === DM_KIND.chat;
  const split = useMemo(() => groupText ? parseBillSplit(message.content) : undefined, [groupText, message.content]);
  const splitUpdate = useMemo(() => groupText ? parseSplitUpdate(message.content) : undefined, [groupText, message.content]);
  const receipt = (privateText && chatReceipt(message.content)) || !!splitUpdate;
  const poll = useMemo(() => message.kind === DM_KIND.chat && !conversation.isSelf ? parseChatPoll(message.content) : undefined, [message.kind, message.content, conversation.isSelf]);
  const game = useMemo(() => message.kind === DM_KIND.chat ? parseGameInvite(message.content) : undefined, [message.kind, message.content]);
  const groupCall = useMemo(() => message.kind === DM_KIND.chat && conversation.group ? parseGroupCall(message.content) : undefined, [message.kind, message.content, conversation.group]);
  const miniApp = useMemo(() => message.kind === DM_KIND.chat ? parseMiniAppInvite(message.content) : undefined, [message.kind, message.content]);
  // A poll's votes are keycap reactions: counted on the poll, not shown again as reactions.
  const reactions = useMemo(() => poll ? allReactions?.filter((group) => !isPollKey(group.emoji)) : allReactions, [poll, allReactions]);
  const { list } = message;
  /** What Copy takes: a list or a poll without its last line, which is for apps. */
  const plainText = list ? listPlainText(list) : poll ? pollPlainText(poll) : message.content;
  const isLocal = message.id.startsWith('local-');
  // Unsent while offline: it goes out by itself once the network returns, so it isn't an error.
  const waiting = mine && message.status === 'failed' && !online && resendsByItself(message);
  // A local message is an upload that has not been sent yet: its file is still in memory.
  const canRetry = isLocal ? !basic : (message.protocol === 'nip04') === basic;
  const canReact = canUseEnhancedActions && !isLocal && message.status !== 'failed';
  const canEdit = mine && isEditable(message, conversation, basic);
  // Group admins can delete anyone's message.
  const canModerate = !!conversation.group?.can.delete;
  const canDelete = (mine || canModerate) && canUseEnhancedActions && message.status !== 'sending';
  // A group's pins belong to the group; in a direct chat they are one's own.
  const ownPin = !conversation.isGroup && !isLocal && !unsent(message) && isSelectable(message);
  const isPinned = conversation.isGroup ? !!conversation.group?.pinned.includes(message.id) : pinnedMessageAt(message.id) !== undefined;
  const groupId = conversation.group?.id;
  const canPin = !!conversation.group?.can.pin && canUseEnhancedActions && !isLocal && !unsent(message);
  const canReply = !isLocal && !imported && message.status !== 'failed' && !conversation.group?.readOnly;
  // Text and files can be forwarded (not calls, buzzes or group invites).
  const canForward = canForwardMessage(message, conversation);
  const selection = useMessageSelection();
  const [forwarding, setForwarding] = useState(false);
  const [selectingText, setSelectingText] = useState(false);
  const [reminding, setReminding] = useState(false);
  const reminder = useReminder(props.viewer, message.id);
  const [reactionsOpen, setReactionsOpen] = useState(false);
  const read = mine && message.created_at <= conversation.peerReadUntil;
  // A stranger's custom emoji would load pictures from their server: show the :code: instead.
  const emojiTags = conversation.isRequest ? undefined : message.tags;
  // Phones can't select part of a bubble, so a link gets its own copy action.
  const link = useMemo(
    () => message.kind === DM_KIND.file ? undefined : tokenize(message.content).find((part): part is UrlPart & { safe: string } => part.type === 'url' && !!part.safe)?.safe,
    [message.kind, message.content],
  );
  /** Double tap leaves a heart on touch screens; a mouse double click selects a word instead. */
  const pointerType = useRef('');
  // Read before the press changes it: a right click on a Mac picks the word under it.
  const notePointer = (event: React.PointerEvent) => {
    pointerType.current = event.pointerType;
    pickedBefore.current = pickedIn(contextTrigger.current);
  };

  const replyHintRef = useRef<HTMLSpanElement>(null);
  const swipeArmed = useRef(false);
  const regularBubble = !isCallOffer(message) && !isTimerMessage(message) && !isGroupJoin(message)
    && !isGroupInvite(message) && !isInviteAnswer(message) && !recoveryNote(message) && !isBuzz(message);
  // A message in another language: translated on the device where the browser can, shown under it.
  const translator = useTranslator(!mine && regularBubble && message.kind !== DM_KIND.file && !invoice && !split && !poll && !list && !game && !miniApp && !receipt ? message.content : undefined);
  const [translation, setTranslation] = useState<{ status: 'busy' } | { status: 'done'; text: string; from: string }>();
  const translate = async () => {
    if (translation) return setTranslation(undefined);
    setTranslation({ status: 'busy' });
    try {
      const result = await translateOnDevice(translator.source, translator.target);
      if (result && result.from !== translator.target) return setTranslation({ status: 'done', ...result });
      setTranslation(undefined);
      toast({ title: result ? t('Already in your language') : t('Could not translate') });
    } catch {
      setTranslation(undefined);
      toast({ title: t('Could not translate'), variant: 'destructive' });
    }
  };
  const resetSwipe = () => {
    const bubble = contextTrigger.current;
    if (bubble) {
      bubble.removeAttribute('data-swiping');
      bubble.style.removeProperty('translate');
    }
    if (replyHintRef.current) replyHintRef.current.style.opacity = '0';
    swipeArmed.current = false;
  };
  // Touch only: a mouse drag selects text.
  useSwipe(contextTrigger, {
    onStart: () => contextTrigger.current?.dataset.state !== 'open',
    onMove: dx => {
      const bubble = contextTrigger.current;
      const hint = replyHintRef.current;
      if (!bubble || !hint) return;
      const pull = Math.abs(dx);
      const progress = Math.min(1, pull / REPLY_SWIPE);
      const distance = Math.min(pull, REPLY_SWIPE) + Math.min(32, Math.max(0, pull - REPLY_SWIPE) * 0.25);
      const armed = pull >= REPLY_SWIPE;
      if (armed && !swipeArmed.current) hapticTick();
      swipeArmed.current = armed;
      bubble.setAttribute('data-swiping', '');
      bubble.style.translate = `${Math.sign(dx) * distance}px 0`;
      hint.style.left = dx < 0 ? 'calc(100% + 4px)' : '';
      hint.style.right = dx > 0 ? 'calc(100% + 4px)' : '';
      hint.style.opacity = String(progress);
      hint.style.scale = String(0.7 + progress * 0.3);
    },
    onCancel: resetSwipe,
    onEnd: dx => {
      resetSwipe();
      if (Math.abs(dx) >= REPLY_SWIPE) onReply(message);
    },
  }, canReply && regularBubble && !tile);

  const react = (emoji: string, custom?: CustomEmoji) => {
    toggleReaction(message, emoji, custom).catch((error: unknown) =>
      toast({ title: t('Reaction failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }),
    );
  };

  const onMenuCloseAutoFocus = (event: Event, trigger: HTMLElement | null) => {
    event.preventDefault();
    if (openPickerAfterMenu.current) {
      openPickerAfterMenu.current = false;
      pickerReturnFocus.current = trigger;
      setReactionPickerOpen(true);
    }
  };

  const closeReactionPicker = () => {
    setReactionPickerOpen(false);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) pickerReturnFocus.current?.focus({ preventScroll: true });
    });
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: t('Copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  const menu = (kit: MenuKit) => {
    const { Item, Separator } = kit;
    const settled = !isLocal && !unsent(message);
    const askable = ai.offered && regularBubble && message.kind !== DM_KIND.file && !!message.content;
    // The rows people rarely need: one tap further, so the menu stays short.
    const more = (
      <>
        {!!reactions?.length && (
          <Item onSelect={() => setReactionsOpen(true)}>
            <Users /> {t('Reactions')}
          </Item>
        )}
        {settled && (
          <Item onSelect={() => toggleStar(message)}>
            {starred ? <StarOff /> : <Star />} {starred ? t('Unstar') : t('Star')}
          </Item>
        )}
        {settled && (
          <Item onSelect={() => setReminding(true)}>
            {reminder ? <BellRing /> : <Bell />} {reminder ? tf('Reminder {when}', { when: formatPostTime(reminder.at) }) : t('Remind me')}
          </Item>
        )}
        {translator.offered && (translator.onDevice ? (
          <Item onSelect={() => void translate()}>
            <Languages /> {translation ? t('Show original') : t('Translate')}
          </Item>
        ) : (
          // Only where the browser can't translate: the text then goes to Google, so it says so.
          <Item onSelect={() => openOutside(webTranslateUrl(translator.source, translator.target))}>
            <Languages /> {t('Translate with Google')}
          </Item>
        ))}
        {askable && (
          <Item onSelect={() => openAssistant({ subject: chatSubject(conversation, mine ? message.pubkey : '', client, message) })}>
            <Sparkles /> {t('Ask the assistant')}
          </Item>
        )}
        {link && (
          <Item onSelect={() => void copy(link)}>
            <Link2 /> {t('Copy link')}
          </Item>
        )}
      </>
    );
    const hasMore = !!reactions?.length || settled || translator.offered || askable || !!link;
    return (
      <MenuPages kit={kit} more={hasMore && more}>
        {canReact && (
          <>
            <div className="flex gap-0.5 p-1" role="group" aria-label={t('Quick reactions')}>
              <QuickReactionItems Item={Item} react={react} />
              <Item
                onSelect={() => { openPickerAfterMenu.current = true; }}
                aria-label={t('More reactions')}
                className="size-9 justify-center rounded-full bg-muted p-0"
              >
                <SmilePlus className="size-5" />
              </Item>
            </div>
            <Separator />
          </>
        )}
        {canReply && (
          // With part of the text picked, the reply quotes that part, like Telegram.
          <Item onSelect={() => onReply(message, quote)}>
            <Reply /> {quote ? t('Quote') : t('Reply')}
          </Item>
        )}
        {message.kind !== DM_KIND.file && message.content && (
          <Item onSelect={() => void copy(pickedText || plainText)}>
            <Copy /> {pickedText ? t('Copy selected text') : t('Copy')}
          </Item>
        )}
        {/* A phone cannot pick text in a bubble (a long press opens this menu), so it gets a window for it. */}
        {message.kind !== DM_KIND.file && message.content && !pickedText && window.matchMedia('(pointer: coarse), (max-width: 767px)').matches && (
          <Item onSelect={() => setSelectingText(true)}>
            <TextSelect /> {t('Select text')}
          </Item>
        )}
        {canForward && (
          <Item onSelect={() => setForwarding(true)}>
            <Forward /> {t('Forward')}
          </Item>
        )}
        {canPin && groupId && (
          <Item
            onSelect={() =>
              setGroupPinned(groupId, message.id, !isPinned).catch((error: unknown) =>
                toast({ title: t('Could not update pin'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }),
              )
            }
          >
            {isPinned ? <PinOff /> : <Pin />} {isPinned ? t('Unpin') : t('Pin')}
          </Item>
        )}
        {ownPin && (
          <Item onSelect={() => toggleMessagePin(message)}>
            {isPinned ? <PinOff /> : <Pin />} {isPinned ? t('Unpin') : t('Pin')}
          </Item>
        )}
        {canEdit && (
          <Item onSelect={() => onEdit(message)}>
            <Pencil /> {t('Edit')}
          </Item>
        )}
        {selection && isSelectable(message) && (
          <Item onSelect={() => selection.toggle([message])}>
            <CircleCheck /> {t('Select')}
          </Item>
        )}
        {message.status === 'failed' && canRetry && (
          <Item onSelect={() => void retryMessage(message)}>
            <RotateCw /> {t('Retry sending')}
          </Item>
        )}
        {message.status === 'failed' && (
          <Item variant="destructive" onSelect={() => discardMessage(message)}>
            <Trash2 /> {t('Discard')}
          </Item>
        )}
        {message.status !== 'failed' && message.status !== 'sending' && (
          <Item variant="destructive" onSelect={() => setConfirmDelete(true)}>
            <Trash2 /> {t('Delete')}
          </Item>
        )}
      </MenuPages>
    );
  };

  const overlays = (
    <>
      {reactionPickerOpen && canReact && (
        <EmojiPicker
          open
          align={mine ? 'end' : 'start'}
          onOpenChange={open => { if (!open) closeReactionPicker(); }}
          onSelect={(emoji, custom) => {
            closeReactionPicker();
            react(emoji, custom);
          }}
        >
          <span aria-hidden="true" className={cn('pointer-events-none absolute top-1/2 size-px', mine ? 'end-4' : 'start-4')} />
        </EmojiPicker>
      )}
      {forwarding && <ForwardDialog messages={[message]} onClose={() => setForwarding(false)} />}
      {selectingText && (
        <SelectTextDialog text={stripFormatting(plainText)} onCopy={(text) => void copy(text)} onClose={() => setSelectingText(false)}
          quoteOf={(picked) => quoteOf(message, picked)}
          onQuote={canReply && message.kind === DM_KIND.chat && message.protocol !== 'nip04' ? (picked) => onReply(message, picked) : undefined} />
      )}
      {reminding && (
        <RemindMeDialog owner={props.viewer} target={message.id} url={`${conversationRoute(conversation.id)}?m=${message.id}`}
          body={reminderText(message)} onClose={() => setReminding(false)} />
      )}
      {/* Who reacted, by emoji. Mounted only while open. */}
      {reactionsOpen && (
        <Dialog open onOpenChange={setReactionsOpen}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>{t('Reactions')}</DialogTitle>
            </DialogHeader>
            <DialogBody className="max-h-[60dvh] space-y-3 overflow-y-auto">
              {(reactions ?? []).map(group => (
                <div key={group.key} className="flex items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary text-lg [--custom-emoji-size:1.375rem]">
                    <CustomEmojiText text={group.emoji} tags={group.custom && emojiTags ? [['emoji', group.custom.shortcode, group.custom.url]] : undefined} />
                  </span>
                  <ul className="min-w-0 flex-1 space-y-1 pt-1.5 text-sm">
                    {group.pubkeys.map(pubkey => (
                      <li key={pubkey} className="truncate text-start" dir="auto">
                        {pubkey === props.viewer ? t('You') : <AuthorName pubkey={pubkey} />}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </DialogBody>
          </DialogContent>
        </Dialog>
      )}
      {confirmDelete && (
        <DeleteMessagesDialog messages={[message]} conversation={conversation} forEveryone={canDelete}
          onClose={() => setConfirmDelete(false)} />
      )}
    </>
  );

  /* -------------------------- disappearing messages --------------------------- */
  if (isTimerMessage(message)) {
    const seconds = timerSeconds(message);
    return (
      <CenteredEvent message={message}>
        <span className="flex max-w-full items-center gap-1.5 rounded-full border bg-background/90 px-3 py-1 text-xs text-muted-foreground">
          <Timer className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <span className="min-w-0 truncate">
            {mine ? t('You') : <AuthorName pubkey={message.pubkey} className="font-medium" />}{' '}
            {seconds > 0 ? `${t('set messages to disappear after')} ${t(timerLabel(seconds))}` : t('turned off disappearing messages')}
          </span>
        </span>
      </CenteredEvent>
    );
  }

  /* ---------------------------------- calls ---------------------------------- */
  if (isCallOffer(message)) {
    const video = isVideoCall(message);
    const other = !conversation.isGroup && !conversation.isSelf ? conversation.participants[0] : undefined;
    return (
      <UnlessMerged callId={callIdOf(message)}>
      <CenteredEvent message={message}>
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 rounded-2xl border bg-background/90 px-3 py-1.5 text-sm">
          <CallRowText outgoing={mine} video={video} callId={callIdOf(message)} />
          {other && calls.supported && (
            <button
              type="button"
              onClick={() => calls.startCall(other, video)}
              className="shrink-0 rounded-full bg-primary px-3 py-1 font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {mine ? t('Call again') : t('Call back')}
            </button>
          )}
        </div>
      </CenteredEvent>
      </UnlessMerged>
    );
  }

  /* --------------------------- joined by invite link -------------------------- */
  if (isGroupJoin(message)) {
    return (
      <CenteredEvent message={message}>
        <span className="max-w-full truncate rounded-full bg-background/80 px-3 py-1 text-xs text-muted-foreground" dir="auto">
          {mine ? t('You joined the group') : (
            <>
              {t('{name} joined the group').split('{name}')[0]}<AuthorName pubkey={message.pubkey} className="font-semibold" />{t('{name} joined the group').split('{name}')[1]}
            </>
          )}
        </span>
      </CenteredEvent>
    );
  }

  /* ------------------------------ invite accepted ----------------------------- */
  if (isInviteAnswer(message)) {
    const [before, after] = t('{name} accepted your invite').split('{name}');
    return (
      <CenteredEvent message={message} delivery={mine && !imported && <DeliveryIcon status={message.status} read={read} waiting={waiting} />}>
        <div className="flex max-w-full flex-col items-center gap-3 rounded-2xl border bg-background/90 px-5 py-4 text-center text-sm">
          {!mine && <UserAvatar pubkey={message.pubkey} className="size-14" />}
          <span className="max-w-full" dir="auto">
            {mine ? t('You accepted the invite 👋') : <>{before}<AuthorName pubkey={message.pubkey} className="font-semibold" />{after}</>}
          </span>
          {!mine && <FollowButton pubkey={message.pubkey} />}
        </div>
      </CenteredEvent>
    );
  }

  /* ------------------------------ recovery friends ---------------------------- */
  const recovery = recoveryNote(message);
  if (recovery) {
    const [before, after] = (recovery === 'chosen' ? t('{name} chose you as a recovery friend') : t('{name} helped recover your account')).split('{name}');
    return (
      <CenteredEvent message={message} delivery={mine && !imported && <DeliveryIcon status={message.status} read={read} waiting={waiting} />}>
        <div className="flex max-w-xs flex-col items-center gap-2 rounded-2xl border bg-background/90 px-5 py-4 text-center text-sm">
          <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-primary/15 text-amber-700 dark:text-amber-300"><KeyRound className="size-5" /></span>
          <span className="max-w-full font-medium" dir="auto">
            {mine ? (recovery === 'chosen' ? t('You chose them as a recovery friend') : t('You sent your piece of the key'))
              : <>{before}<AuthorName pubkey={message.pubkey} className="font-semibold" />{after}</>}
          </span>
          {!mine && recovery === 'chosen' && <span className="text-muted-foreground">{t('If they lose their key, they send you a link. Talk to them before you help.')}</span>}
          {!mine && recovery === 'helped' && (
            <>
              <span className="text-muted-foreground">{t('Not you? Change your recovery friends now.')}</span>
              <Button asChild size="sm" className="rounded-full"><Link to="/settings">{t('Open settings')}</Link></Button>
            </>
          )}
        </div>
      </CenteredEvent>
    );
  }

  /* ------------------------------ group invites ------------------------------ */
  if (isGroupInvite(message)) {
    const invite = parseInvite(message);
    return (
      <CenteredEvent message={message}>
        <div className="flex max-w-full items-center gap-2 rounded-full border bg-background/90 py-1.5 pe-1.5 ps-3 text-sm">
          <Users className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="min-w-0 truncate" dir="auto">
            {mine ? t('You sent an invite to') : t('Invite to')} <b>{invite?.name ?? t('a group')}</b>
          </span>
          {invite && (
            <Link
              to={chatPath(invite.groupId)}
              className="shrink-0 rounded-full bg-primary px-3 py-0.5 font-semibold text-primary-foreground hover:bg-primary/90"
            >
              {t('Open')}
            </Link>
          )}
        </div>
      </CenteredEvent>
    );
  }

  /* -------------------------------- EFFECTS -------------------------------- */
  const effect = chatEffect(message);
  if (effect) {
    const fresh = nowSeconds() - message.created_at < 20;
    const words = effectWords(effect);
    const [before, after] = words.theirs.split('{name}');
    return (
      <CenteredEvent message={message} delivery={mine && !imported && <DeliveryIcon status={message.status} read={read} waiting={waiting} />}>
        {replyTarget && (
          // Sent on a message: that message, to jump to.
          <button
            type="button"
            onClick={() => onJump(replyTarget.id)}
            className="flex min-w-0 max-w-full items-center gap-1.5 justify-self-center rounded-full bg-background/80 px-2.5 py-0.5 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <Reply aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="sr-only">{t('Reply to')} </span>
            <span className="min-w-0 truncate" dir="auto">
              <PreviewText text={messagePreview(replyTarget)} tags={conversation.isRequest ? undefined : replyTarget.tags} />
            </span>
          </button>
        )}
        <div className={cn(
          'grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 rounded-2xl border px-3 py-1.5 text-sm font-semibold shadow-sm',
          EFFECT_LOOK[effect.name],
          fresh && 'buzz-bubble-fresh',
        )}>
          <EffectMark effect={effect} className="size-7" lit={fresh} />
          <span dir="auto" className="wrap-anywhere">
            {mine ? words.mine : <>{before}<AuthorName pubkey={message.pubkey} />{after}</>}
          </span>
        </div>
      </CenteredEvent>
    );
  }

  /* -------------------------------- BUZZ!!! -------------------------------- */
  if (isBuzz(message)) {
    const fresh = nowSeconds() - message.created_at < 20;
    return (
      <CenteredEvent message={message} delivery={mine && !imported && <DeliveryIcon status={message.status} read={read} waiting={waiting} />}>
        <div className={cn(
          'grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 rounded-2xl border border-amber-300/80 bg-amber-100 px-3 py-1.5 text-sm font-semibold text-amber-950 shadow-sm dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-100',
          fresh && 'buzz-bubble-fresh',
        )}>
          <BeeMark className="size-7" wiggle={fresh} />
          <span dir="auto" className="wrap-anywhere">
            {mine ? t('You sent a BUZZ!!!') : (
              <>
                {t('{name} sent you a BUZZ!!!').split('{name}')[0]}<AuthorName pubkey={message.pubkey} />{t('{name} sent you a BUZZ!!!').split('{name}')[1]}
              </>
            )}
          </span>
        </div>
      </CenteredEvent>
    );
  }

  /* -------------------------------- album tile -------------------------------- */
  if (tile) {
    return (
      <div id={`msg-${message.id}`} className="group relative size-full">
        <ContextMenu onOpenChange={notePicked}>
          <ContextMenuTrigger asChild>
            <div
              ref={contextTrigger}
              data-bubble=""
              tabIndex={-1}
              className="message-in size-full select-none"
              onPointerDown={notePointer}
              onDoubleClick={() => {
                if (!canReact || pointerType.current === 'mouse') return;
                hapticTick();
                if (!reactions?.some(group => group.emoji === '❤️' && group.mine)) react('❤️');
              }}
            >
              <EncryptedFile message={message} tile />
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-56" onCloseAutoFocus={e => onMenuCloseAutoFocus(e, contextTrigger.current)}>
            {menu(CONTEXT_KIT)}
          </ContextMenuContent>
        </ContextMenu>

        <span className="absolute end-1 top-1">
          <ActionsButton ref={actionsButton} onOpenChange={notePickedNow} onCloseAutoFocus={e => onMenuCloseAutoFocus(e, actionsButton.current)}
            className="mb-0 bg-black/45 text-white backdrop-blur-sm hover:bg-black/60">
            {menu(DROPDOWN_KIT)}
          </ActionsButton>
        </span>

        {isLocal && message.status === 'sending' && (
          <button type="button" aria-label={t('Cancel')} onClick={() => discardMessage(message)}
            className="absolute start-1 top-1 grid size-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none pointer-coarse:size-11">
            <X className="size-4" />
          </button>
        )}

        {message.status === 'failed' && (
          <span className="absolute inset-0 flex items-center justify-center gap-2 bg-black/45">
            {canRetry && !waiting && (
              <button type="button" aria-label={t('Retry')} onClick={() => void retryMessage(message)}
                className="grid size-11 place-items-center rounded-full bg-white/90 text-stone-950 hover:bg-white focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
                <RotateCw className="size-5" />
              </button>
            )}
            <button type="button" aria-label={t('Discard')} onClick={() => discardMessage(message)}
              className="grid size-11 place-items-center rounded-full bg-black/60 text-white hover:bg-black/75 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
              {waiting ? <Clock className="size-5" aria-label={t('Sends when online')} /> : <Trash2 className="size-5" />}
            </button>
          </span>
        )}

        {reactions && reactions.length > 0 && (
          <span className="absolute start-1 bottom-1 flex max-w-[calc(100%-0.5rem)] flex-wrap gap-1">
            {reactions.map((group) => (
              <EmojiReactionButton
                key={group.key}
                emoji={group.emoji}
                tags={group.custom && emojiTags ? [['emoji', group.custom.shortcode, group.custom.url]] : undefined}
                count={group.pubkeys.length}
                readOwner={props.viewer}
                readIds={group.readIds}
                selected={!!group.mine}
                onClick={() => react(group.emoji, group.custom)}
                disabled={!canReact}
              />
            ))}
          </span>
        )}

        {last && (
          <span className="pointer-events-none absolute end-1 bottom-1 flex items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-[11px] leading-none whitespace-nowrap text-white backdrop-blur-sm select-none">
            {expiresAt !== undefined && <TimeLeft expiresAt={expiresAt} />}
            {starred && <Star className="size-3 fill-current" aria-label={t('Starred')} />}
            {isPinned && <Pin className="size-3" aria-label={t('Pinned')} />}
            <RelativeTime seconds={message.created_at} clock />
            {mine && !imported && <DeliveryIcon status={message.status} read={read} waiting={waiting} className="size-3.5" />}
          </span>
        )}
        {overlays}
      </div>
    );
  }

  /* ------------------------------ regular bubble ----------------------------- */
  const emojiOnly = message.kind !== DM_KIND.file && isEmojiOnly(message.content, emojiTags ?? []);
  const floatingEmoji = emojiOnly && !replyTarget;
  // A round video message stands on its own too, unless it quotes the message it replies to.
  const roundVideo = isVideoNote(message) && !replyTarget;
  const bare = floatingEmoji || roundVideo;
  const isPhoto = message.kind === DM_KIND.file && !isViewOnce(message) && (message.tags.find(([name]) => name === 'file-type')?.[1] ?? '').startsWith('image/');
  const mediaLayout = message.kind === DM_KIND.file || emojiOnly ? { hasMedia: false, onlyMedia: false } : mediaLayoutOf(message.content);
  const showAuthor = conversation.isGroup && !mine && first;
  const showAvatar = conversation.isGroup && !mine;

  const meta = (
    <span
      className={cn(
        'flex items-center gap-1 self-end text-[11px] leading-none whitespace-nowrap select-none',
        bare ? 'rounded-full bg-background/80 px-2 py-1 text-muted-foreground shadow-sm' : 'text-bubble-meta',
        !bare && (message.kind === DM_KIND.file || mediaLayout.onlyMedia) && 'px-1.5 pb-0.5',
      )}
    >
      {expiresAt !== undefined && <TimeLeft expiresAt={expiresAt} />}
      {starred && <Star className="size-3 fill-current" aria-label={t('Starred')} />}
      {isPinned && <Pin className="size-3" aria-label={t('Pinned')} />}
      {edited && <span>{t('edited')}</span>}
      {mine && isSilentMessage(message) && <BellOff className="size-3" aria-label={t('Without sound')} />}
      {isAwayMessage(message) && <span>{t('Away message')}</span>}
      {/* The day is on the divider above; a bubble only needs the time. */}
      <RelativeTime seconds={message.created_at} clock />
      {mine && !imported && <DeliveryIcon status={message.status} read={read} waiting={waiting} className="size-3.5" />}
      {message.protocol === 'nip04' && <span title={t('Sent with basic encryption')}>{t('· Basic')}</span>}
    </span>
  );

  return (
    <div
      id={`msg-${message.id}`}
      className={cn(
        'group relative flex items-end gap-2 overflow-x-clip rounded-lg px-2 md:px-4',
        mine ? 'justify-end' : 'justify-start',
        first ? 'mt-2' : 'mt-0.5',
      )}
    >
      {showAvatar &&
        (last ? (
          <ProfileLink pubkey={message.pubkey} className="shrink-0 rounded-full" aria-label={t('Open profile')}>
            <UserAvatar pubkey={message.pubkey} className="size-8" />
          </ProfileLink>
        ) : (
          <span className="w-8 shrink-0" aria-hidden="true" />
        ))}

      {mine && <ActionsButton ref={actionsButton} onOpenChange={notePickedNow} onCloseAutoFocus={e => onMenuCloseAutoFocus(e, actionsButton.current)}>{menu(DROPDOWN_KIT)}</ActionsButton>}

      <div className={cn('flex max-w-[min(85%,36rem)] min-w-0 flex-col', mine ? 'items-end' : 'items-start')}>
        <ContextMenu onOpenChange={notePicked}>
          <ContextMenuTrigger asChild>
            <div
              ref={contextTrigger}
              data-bubble=""
              tabIndex={-1}
              onPointerDown={notePointer}
              // Two quick taps leave a heart, like other messengers. Links, buttons and media keep their own taps.
              // With a mouse, two clicks beside the text reply, like Telegram; on the text they pick a word.
              onDoubleClick={(event) => {
                const inside = (selector: string) => event.target instanceof Element && !!event.target.closest(selector);
                if (inside('a, button:not(.moving-emoji), video, audio, input')) return;
                if (pointerType.current === 'mouse') {
                  if (canReply && !inside('[data-message-text]')) onReply(message);
                  return;
                }
                if (!canReact) return;
                hapticTick();
                if (!reactions?.some(group => group.emoji === '❤️' && group.mine)) react('❤️');
              }}
              className={cn(
                'message-in relative max-w-full select-none md:select-text',
                canReply && 'touch-pan-y touch-pinch-zoom transition-[translate] duration-200 ease-out data-[swiping]:select-none! data-[swiping]:transition-none motion-reduce:transition-none',
                replyTarget && 'min-w-[min(11rem,54vw)]',
                !bare && [
                  'rounded-2xl px-3 py-1.5 shadow-sm',
                  mine ? 'bg-bubble-out text-bubble-out-foreground' : 'bg-bubble-in text-bubble-in-foreground',
                  last && (mine ? 'rounded-ee-md' : 'rounded-es-md'),
                ],
                message.kind === DM_KIND.file && !roundVideo && (isPhoto ? 'p-1' : 'p-1.5'),
                // A message that is only a picture, video, audio or file gets a thin frame.
                message.kind !== DM_KIND.file && mediaLayout.onlyMedia && 'p-1'
              )}
            >
              {canReply && <span ref={replyHintRef} aria-hidden="true"
                className="pointer-events-none absolute top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full bg-background/90 text-foreground opacity-0 shadow-sm">
                <Reply className="size-4" />
              </span>}
              {showAuthor && (
                <AuthorName
                  pubkey={message.pubkey}
                  className={cn('block truncate text-sm font-semibold text-amber-700 dark:text-amber-400', message.kind === DM_KIND.file && 'px-1.5 pt-0.5')}
                />
              )}

              {imported && !conversation.importedFrom && first && (
                <span className={cn('block text-xs font-medium opacity-70', message.kind === DM_KIND.file && 'px-1.5 pt-0.5')}>{tf('From {name}', { name: imported })}</span>
              )}

              {getTagValue(message, 'forwarded') === '1' && (
                <span className={cn('flex items-center gap-1 text-xs font-medium opacity-70', message.kind === DM_KIND.file && 'px-1.5 pt-0.5')}>
                  <Forward aria-hidden="true" className="size-3.5 shrink-0 rtl:-scale-x-100" />{t('Forwarded')}
                </span>
              )}

              {replyTarget && (
                <button
                  type="button"
                  onClick={() => {
                    onJump(replyTarget.id);
                    if (replyQuote) flashQuote(replyTarget.id, replyQuote);
                  }}
                  className="relative mb-2 grid w-full min-w-0 gap-0.5 rounded-lg bg-black/5 py-2 pe-3 ps-3 text-start hover:bg-black/10 focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-colors before:absolute before:inset-y-2 before:start-0 before:w-0.5 before:rounded-full before:bg-amber-600 dark:bg-white/7 dark:before:bg-amber-400 dark:hover:bg-white/12"
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-xs leading-4 font-semibold text-amber-900 dark:text-amber-200">
                    <Reply aria-hidden="true" className="size-3.5 shrink-0" />
                    <span className="sr-only">{t('Reply to')} </span>
                    <AuthorName pubkey={replyTarget.pubkey} className="min-w-0 truncate" />
                  </span>
                  <span className="line-clamp-2 min-w-0 text-start text-sm leading-6 wrap-anywhere [--custom-emoji-size:1.4rem] [--native-emoji-size:1.3rem]" dir="auto">
                    {replyQuote ? <>“{replyQuote}”</> : <PreviewText text={messagePreview(replyTarget)} tags={conversation.isRequest ? undefined : replyTarget.tags} />}
                  </span>
                </button>
              )}

              <div className="flex min-w-0 flex-col gap-1">
                {invoice ? (
                  <ChatPaymentCard key={invoice.paymentHash} message={message} terms={invoice} viewer={props.viewer} conversation={conversation} />
                ) : split ? (
                  <BillSplitCard message={message} split={split} viewer={props.viewer} conversation={conversation} />
                ) : game ? (
                  <Suspense fallback={<Skeleton className="h-20 w-64 max-w-full rounded-xl" />}><GameCard gameId={game} /></Suspense>
                ) : miniApp ? (
                  <MiniAppCard app={miniApp} />
                ) : groupCall ? (
                  <GroupCallCard message={message} call={groupCall} conversation={conversation} />
                ) : poll ? (
                  <ChatPollCard message={message} poll={poll} own={mine} reactions={allReactions} canVote={canUseEnhancedActions && !isLocal && !unsent(message)} />
                ) : list ? (
                  <SharedListCard message={message} list={list} showWho={conversation.isGroup}
                    canChange={canUseEnhancedActions && !isLocal && !unsent(message) && !conversation.isRequest && !conversation.group?.readOnly} />
                ) : splitUpdate ? (
                  <span className="py-1 text-sm">{splitUpdate.type === 'paid' ? t('Paid their share') : t('Marked a share paid')}</span>
                ) : receipt ? (
                  <span className="py-1 text-sm">{t('Payment update')}</span>
                ) : message.kind === DM_KIND.file ? (
                  <EncryptedFile message={message} />
                ) : liveUntil(message) !== undefined ? (
                  <LiveLocationCard message={message} mine={mine} conversation={conversation} />
                ) : emojiOnly ? (
                  <p className={cn('standalone-emoji max-w-full leading-tight wrap-anywhere', isSticker(message.content, emojiTags ?? []) && 'sticker-message', isSingleEmoji(message.content) && 'single-emoji', floatingEmoji ? 'self-end' : 'self-start')} aria-label={message.content}>
                    <BigEmoji text={message.content} tags={emojiTags} />
                  </p>
                ) : (
                  <MessageText content={message.content} emojiTags={emojiTags} previews={!conversation.isRequest} compact={mediaLayout.hasMedia} fullMedia={false} formatting className="text-base leading-snug"
                    renderShared={reference => <SharedPostCard reference={reference} preview={settings.linkPreviews && !conversation.isRequest} />} />
                )}
                {translation?.status === 'busy' && (
                  <span role="status" className="flex items-center gap-1.5 text-sm opacity-70">
                    <Loader2 aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />{t('Translating…')}
                  </span>
                )}
                {translation?.status === 'done' && (
                  <div className="border-s-2 border-current/25 ps-2">
                    <p dir="auto" className="text-base leading-snug break-words whitespace-pre-wrap">{translation.text}</p>
                    <p className="mt-0.5 text-xs opacity-70">{tf('Translated from {language}', { language: languageName(translation.from) })}</p>
                  </div>
                )}
                {meta}
              </div>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-56" onCloseAutoFocus={e => onMenuCloseAutoFocus(e, contextTrigger.current)}>
            {menu(CONTEXT_KIT)}
          </ContextMenuContent>
        </ContextMenu>

        {reactions && reactions.length > 0 && (
          <div className={cn('mt-1 flex flex-wrap gap-x-2 gap-y-1', mine ? 'justify-end' : 'justify-start')}>
            {reactions.map((group) => (
              <EmojiReactionButton
                key={group.key}
                emoji={group.emoji}
                tags={group.custom && emojiTags ? [['emoji', group.custom.shortcode, group.custom.url]] : undefined}
                count={group.pubkeys.length}
                readOwner={props.viewer}
                readIds={group.readIds}
                selected={!!group.mine}
                onClick={() => react(group.emoji, group.custom)}
                disabled={!canReact}
              />
            ))}
          </div>
        )}

        {isLocal && message.status === 'sending' && (
          <button type="button" className="mt-1 text-xs font-medium text-muted-foreground underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:pe-3" onClick={() => discardMessage(message)}>
            {t('Cancel')}
          </button>
        )}

        {message.status === 'failed' && (
          <div className={cn('mt-1 flex items-center gap-3 text-xs font-medium pointer-coarse:gap-1', waiting ? 'text-muted-foreground' : 'text-destructive')}>
            {waiting ? (
              <span className="flex items-center gap-1">
                <Clock aria-hidden="true" className="size-3.5" />
                {t('Sends when online')}
              </span>
            ) : (
              <span>{online ? t('Not delivered') : t('Sends when online')}</span>
            )}
            {canRetry && !waiting && (
              <button type="button" className="underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:px-2" onClick={() => void retryMessage(message)}>
                {t('Retry')}
              </button>
            )}
            <button type="button" className="underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:px-2" onClick={() => discardMessage(message)}>
              {t('Discard')}
            </button>
          </div>
        )}
      </div>

      {!mine && <ActionsButton ref={actionsButton} onOpenChange={notePickedNow} onCloseAutoFocus={e => onMenuCloseAutoFocus(e, actionsButton.current)}>{menu(DROPDOWN_KIT)}</ActionsButton>}
      {overlays}
    </div>
  );
}

/** On a disappearing message: how long it has left, counting down. */
function TimeLeft({ expiresAt }: { expiresAt: number }) {
  const clock = useMemo(() => watchTimeLeft(expiresAt * 1000), [expiresAt]);
  const left = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getSnapshot);
  return (
    <span className="flex items-center gap-0.5 tabular-nums" title={tf('Disappears in {time}', { time: left })}>
      <Timer className="size-3" aria-hidden="true" />
      <span className="sr-only">{t('Disappears in')} </span>
      {left}
    </span>
  );
}

function ActionsButton({ children, ref, onCloseAutoFocus, onOpenChange, className }: {
  children: ReactNode;
  ref: Ref<HTMLButtonElement>;
  onCloseAutoFocus(event: Event): void;
  onOpenChange?(open: boolean): void;
  className?: string;
}) {
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          ref={ref}
          type="button"
          aria-label={t('Message actions')}
          className={cn('mb-1 hidden size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-background/80 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[state=open]:opacity-100 md:flex pointer-coarse:opacity-100', className)}
        >
          <MoreHorizontal className="size-4" />
        </button>
      </DropdownMenuTrigger>
      {/* Don't pull focus back to the trigger: "Reply"/"Edit" move it to the composer. */}
      {/* Wide enough for the whole row of quick reactions. */}
      <DropdownMenuContent className="min-w-56" onCloseAutoFocus={onCloseAutoFocus}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
