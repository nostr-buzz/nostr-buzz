import type { NostrEvent } from '@nostrify/nostrify';
import {
  AtSign, Ban, Bell, BellOff, BellRing, Bookmark, Braces, ChevronDown, Copy, Eye, EyeOff, FileText, Flag, Hash, Link2, ListPlus, type LucideIcon, MessageSquare, MoreHorizontal, PanelLeft, Pin, PinOff, Share, Sparkles, Tag, Trash2,
  UserMinus, UserPlus,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { nip19 } from 'nostr-tools';
import { type ReactNode, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { BlockDialog } from '@/components/chat/BlockControls';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { RelativeTime } from '@/components/RelativeTime';
import { RemindMeDialog } from '@/components/RemindMeDialog';
import { DeletePostDialog } from '@/components/social/DeletePostDialog';
import { AddToListDialog } from '@/components/social/Lists';
import { ComposeDialog } from '@/components/social/PostComposer';
import { LabelDialog } from '@/components/social/PostLabels';
import { PostSummary } from '@/components/social/PostSummary';
import { RawEventDialog } from '@/components/social/RawEventDialog';
import { ReportDialog } from '@/components/social/ReportDialog';
import { PostShareSheet } from '@/components/social/ShareSheet';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ToastAction } from '@/components/ui/toast';
import { useAi } from '@/hooks/useAi';
import { useAuthor } from '@/hooks/useAuthor';
import { useMutedThreads, useMuteThread } from '@/hooks/useBlockList';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useIsFollowing, useSetFollowing } from '@/hooks/useFollowActions';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useBookmarkKeys, usePinnedId, useSetBookmark, useSetPin } from '@/hooks/useLists';
import { useSocialChatReference } from '@/hooks/useSocialChatReference';
import { useToast } from '@/hooks/useToast';
import { openAssistant, postSubject } from '@/lib/ai/assistant';
import { cachedAuthor } from '@/lib/authorCache';
import { readableMentions } from '@/lib/mentions';
import { chatPath } from '@/lib/chatPath';
import { setSocialReplyDraft } from '@/lib/drafts';
import { displayName, publicName } from '@/lib/format';
import { t, tf } from '@/lib/i18n';
import { useReminder } from '@/lib/reminders';
import { articleRelayHints } from '@/lib/social/articles';
import { hiddenPartOf, partLabel, readHidden } from '@/lib/social/feedFilter';
import { isAddressable, isLibraryKind } from '@/lib/social/library';
import { bookmarkKey } from '@/lib/social/lists';
import { MAX_NAV_PINS, navPin, navPinId } from '@/lib/social/navPins';
import { contentWarning, NOTE, postRoute, replyInfo, shareUrl } from '@/lib/social/notes';
import { formatPostTime } from '@/lib/social/postQueue';
import { cn } from '@/lib/utils';

type Step = 'menu' | 'share' | 'mention' | 'list' | 'remind' | 'labels' | 'source' | 'delete' | 'report' | 'block';

interface PostSheetsProps {
  event: NostrEvent;
  /** The post's own page. */
  path?: string;
  /** The public link and name, when they are not the usual ones. */
  url?: string;
  title?: string;
  relayHints?: string[];
  /** Already on the post's own page. */
  here?: boolean;
  onClose: () => void;
}

/** Everything that can be done with a post, one window at a time: the menu, sharing, and what they open. */
export function PostSheets({ start, ...props }: PostSheetsProps & { start: 'menu' | 'share' }) {
  const { event, path = postRoute(event), url = shareUrl(event), title, relayHints = [], onClose } = props;
  const { user } = useCurrentUser();
  const [step, setStep] = useState<Step>(start);
  const closed = (open: boolean) => { if (!open) onClose(); };
  switch (step) {
    case 'menu': return <MenuSheet {...props} path={path} url={url} relayHints={relayHints} onStep={setStep} />;
    case 'share': return <PostShareSheet event={event} path={path} url={url} title={title} onMore={() => setStep('menu')} onClose={onClose} />;
    case 'mention': return <ComposeDialog open onOpenChange={closed} initialText={`nostr:${nip19.npubEncode(event.pubkey)} `} />;
    case 'list': return <AddToListDialog pubkey={event.pubkey} onClose={onClose} />;
    case 'remind': return user ? <RemindMeDialog owner={user.pubkey} target={event.id} body={title ?? event.content} url={path} onClose={onClose} /> : null;
    case 'labels': return <LabelDialog event={event} onClose={onClose} />;
    case 'source': return <RawEventDialog event={event} onClose={onClose} />;
    case 'delete': return <DeletePostDialog targets={[event]} relayHints={relayHints} onClose={onClose} />;
    case 'report': return <ReportDialog pubkey={event.pubkey} eventId={event.id} onClose={onClose} />;
    case 'block': return <BlockDialog pubkey={event.pubkey} open onOpenChange={closed} />;
  }
}

/** The "…" of a post. */
export function PostMenu({ className, ...props }: Omit<PostSheetsProps, 'onClose'> & { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label={t('Post options')} aria-haspopup="dialog" onClick={() => setOpen(true)}
        className={cn('-my-1 flex items-center justify-center rounded-full p-1.5 text-muted-foreground hover:bg-sky-500/10 hover:text-sky-500 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:-my-2.5 pointer-coarse:-me-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11', className)}>
        <MoreHorizontal className="size-[18px]" />
      </button>
      {open && <PostSheets {...props} start="menu" onClose={() => setOpen(false)} />}
    </>
  );
}

const row = 'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-start text-[15px] font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50';

function Row({ icon: Icon, danger, disabled, onClick, children }: { icon: LucideIcon; danger?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <li>
      <button type="button" disabled={disabled} onClick={onClick} className={cn(row, danger && 'text-destructive hover:bg-destructive/10')}>
        <Icon aria-hidden="true" className={cn('size-5 shrink-0', !danger && 'text-muted-foreground')} />
        <span dir="auto" className="min-w-0 flex-1 truncate">{children}</span>
      </button>
    </li>
  );
}

function Section({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t py-2">
      {title && <h3 dir="auto" className="truncate px-3 pt-1 pb-1.5 text-xs font-semibold text-muted-foreground">{title}</h3>}
      <ul>{children}</ul>
    </section>
  );
}

function Quick({ icon: Icon, label, on, onClick }: { icon: LucideIcon; label: string; on?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className="group flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-2xl py-1 text-xs leading-tight font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className={cn('grid size-12 place-items-center rounded-full group-hover:brightness-95 group-active:scale-90 motion-safe:transition-transform', on ? 'bg-primary text-primary-foreground' : 'bg-muted')}>
        <Icon aria-hidden="true" className={cn('size-5', on && 'fill-current')} />
      </span>
      <span className="line-clamp-2 w-full px-0.5 text-center text-balance">{label}</span>
    </button>
  );
}

function MenuSheet({ event, path, url, relayHints, here, onStep, onClose }: PostSheetsProps & { path: string; url: string; relayHints: string[]; onStep: (step: Step) => void }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { settings: { hiddenPosts, navPins }, updateSettings } = useChatSettings();
  const metadata = useAuthor(event.pubkey).data?.metadata;
  const name = displayName(event.pubkey, metadata);
  const mine = user?.pubkey === event.pubkey;

  const ai = useAi();
  const client = useQueryClient();
  const key = bookmarkKey(event);
  const saved = useBookmarkKeys().has(key);
  const save = useSetBookmark();
  const reminder = useReminder(user?.pubkey, event.id);
  const pinned = usePinnedId(event.pubkey) === event.id;
  const pin = useSetPin();
  // A thread is named by its first post, so muting works from any reply in it.
  const threadId = replyInfo(event).rootId ?? event.id;
  const quiet = useMutedThreads().has(threadId);
  const muteThread = useMuteThread();
  const reference = useSocialChatReference(event, isAddressable(event.kind) ? path : postRoute(event, articleRelayHints(relayHints)));
  const following = useIsFollowing(event.pubkey);
  const { follow, unfollow, pending } = useSetFollowing();
  const part = hiddenPartOf(event);
  const hidden = readHidden(hiddenPosts);
  const inMenu = navPins.some(({ id }) => id === navPinId(event));

  /** Does it and closes, the way a menu does. */
  const act = (task: () => void) => () => { onClose(); task(); };
  const failed = (title: string) => (error: unknown) => toast({ title, description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
  const copy = (value: string, copied: string) => act(() => void navigator.clipboard.writeText(value).then(
    () => toast({ title: copied }), () => toast({ title: t('Could not copy'), variant: 'destructive' })));
  // Said at once, like the tap itself; only a failure speaks up later.
  const bookmark = act(() => {
    toast({ title: saved ? t('Bookmark removed') : t('Bookmarked') });
    save.mutate({ key, save: !saved }, { onError: failed(saved ? t('Could not remove the bookmark') : t('Could not bookmark')) });
  });
  const togglePin = act(() => pin.mutate({ id: event.id, pin: !pinned }, {
    onSuccess: () => toast({ title: pinned ? t('Unpinned') : t('Pinned') }),
    onError: failed(pinned ? t('Could not unpin') : t('Could not pin')),
  }));
  const toggleInMenu = act(() => {
    if (!inMenu && navPins.length >= MAX_NAV_PINS) {
      toast({ title: tf('The side menu holds {n} posts', { n: MAX_NAV_PINS }), variant: 'destructive' });
      return;
    }
    updateSettings({ navPins: inMenu ? navPins.filter(({ id }) => id !== navPinId(event)) : [...navPins, navPin(event, publicName(event.pubkey, metadata), path)] });
    toast({ title: inMenu ? t('Removed from the side menu') : t('Added to the side menu') });
  });
  const toggleKind = part && act(() => {
    const was = hidden.includes(part);
    updateSettings({ hiddenPosts: (was ? hidden.filter((other) => other !== part) : [...hidden, part]).join(',') });
    toast({
      title: tf(was ? '{name}: shown on Home' : '{name}: hidden from Home', { name: partLabel(part) }),
      action: <ToastAction altText={t('Undo')} onClick={() => updateSettings({ hiddenPosts })}>{t('Undo')}</ToastAction>,
    });
  });
  const words = !isLibraryKind(event.kind) && !!event.content.trim();
  const warning = contentWarning(event);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent flush showCloseButton={!isMobile} className="max-h-[88dvh] gap-0 sm:max-w-md" onOpenAutoFocus={(focus) => focus.preventDefault()}>
        <DialogTitle className={cn('shrink-0 px-6 pt-5 pb-3', isMobile && 'sr-only')}>{t('Post options')}</DialogTitle>
        <DialogDescription className="sr-only">{tf('Open post by {name}', { name })}</DialogDescription>
        <ScrollArea asChild data-modal-scroll="" className="flex-auto">
          <div className="overscroll-contain px-4 pb-4 max-sm:pt-7">
            {/* What the menu is about. A link in it leaves the menu behind. */}
            <div className="rounded-2xl border px-3 py-2.5" onClick={(click) => { if (click.target instanceof Element && click.target.closest('a')) onClose(); }}>
              <p className="flex h-6 min-w-0 items-center gap-1.5 text-sm">
                <UserAvatar pubkey={event.pubkey} className="size-5" />
                <AuthorName pubkey={event.pubkey} className="min-w-0 truncate font-bold" />
                <span className="shrink-0 text-muted-foreground" aria-hidden="true">·</span>
                <RelativeTime seconds={event.created_at} short className="shrink-0 text-muted-foreground" />
              </p>
              <div className="max-h-56 overflow-hidden">
                {warning ? <p className="mt-1 text-sm text-muted-foreground">{warning}</p> : <PostSummary event={event} />}
              </div>
            </div>

            <div className="flex justify-center gap-1 py-4">
              {user && <Quick icon={Bookmark} label={saved ? t('Remove bookmark') : t('Bookmark')} on={saved} onClick={bookmark} />}
              <Quick icon={Link2} label={t('Copy link')} onClick={copy(url, t('Link copied'))} />
              <Quick icon={Share} label={t('Share')} onClick={() => onStep('share')} />
              {user && <Quick icon={reminder ? BellRing : Bell} label={reminder ? tf('Reminder {when}', { when: formatPostTime(reminder.at) }) : t('Remind me')} onClick={() => onStep('remind')} />}
            </div>

            <Section>
              {!here && <Row icon={FileText} onClick={act(() => navigate(path))}>{t('Open post')}</Row>}
              {words && <Row icon={Copy} onClick={copy(event.content, t('Text copied'))}>{t('Copy text')}</Row>}
              {words && !warning && ai.offered && <Row icon={Sparkles} onClick={act(() => openAssistant({ subject: postSubject(name, readableMentions(event.content, (pubkey) => displayName(pubkey, cachedAuthor(client, pubkey)?.metadata))) }))}>{t('Ask the assistant')}</Row>}
              <Row icon={PanelLeft} onClick={toggleInMenu}>{inMenu ? t('Remove from the side menu') : t('Add to the side menu')}</Row>
              {mine && event.kind === NOTE && <Row icon={pinned ? PinOff : Pin} onClick={togglePin}>{pinned ? t('Unpin from profile') : t('Pin to profile')}</Row>}
            </Section>

            {(toggleKind || user) && (
              <Section title={t('What you see')}>
                {user && !isAddressable(event.kind) && <Row icon={quiet ? Bell : BellOff} onClick={act(() => muteThread(threadId, !quiet))}>{quiet ? t('Unmute thread') : t('Mute thread')}</Row>}
                {part && toggleKind && <Row icon={hidden.includes(part) ? Eye : EyeOff} onClick={toggleKind}>{tf(hidden.includes(part) ? 'Show on Home: {name}' : 'Hide from Home: {name}', { name: partLabel(part) })}</Row>}
              </Section>
            )}

            {user && !mine && (
              <Section title={name}>
                <Row icon={following ? UserMinus : UserPlus} disabled={pending} onClick={act(() => following ? unfollow(event.pubkey) : follow(event.pubkey))}>{following ? t('Unfollow') : t('Follow')}</Row>
                <Row icon={MessageSquare} onClick={act(() => {
                  // The post goes along, ready to answer, when a chat can show it as a card.
                  if (reference) setSocialReplyDraft(user.pubkey, event.pubkey, reference);
                  navigate(chatPath(event.pubkey));
                })}>{t('Message')}</Row>
                <Row icon={AtSign} onClick={() => onStep('mention')}>{t('Mention in a post')}</Row>
                <Row icon={ListPlus} onClick={() => onStep('list')}>{t('Add to list')}</Row>
                <Row icon={Ban} danger onClick={() => onStep('block')}>{t('Block')}</Row>
                <Row icon={Flag} danger onClick={() => onStep('report')}>{t('Report post')}</Row>
              </Section>
            )}

            <Collapsible className="border-t py-2">
              <CollapsibleTrigger className={cn(row, 'group')}>
                <span className="flex-1">{t('Advanced')}</span>
                <ChevronDown aria-hidden="true" className="size-5 text-muted-foreground group-data-[state=open]:rotate-180 motion-safe:transition-transform" />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ul>
                  {user && <Row icon={Tag} onClick={() => onStep('labels')}>{t('Labels')}</Row>}
                  <Row icon={Hash} onClick={copy(path.slice(1), t('Address copied'))}>{t('Copy Nostr address')}</Row>
                  <Row icon={Braces} onClick={() => onStep('source')}>{t('View source')}</Row>
                </ul>
              </CollapsibleContent>
            </Collapsible>

            {mine && <Section><Row icon={Trash2} danger onClick={() => onStep('delete')}>{t('Delete post')}</Row></Section>}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
