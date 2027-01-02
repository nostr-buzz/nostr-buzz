import {
  Ban,
  Bell,
  Camera,
  ChevronRight,
  Copy,
  Link2,
  Loader2,
  LogOut,
  MessageSquare,
  MessageSquareOff,
  MoreVertical,
  Newspaper,
  NotebookPen,
  Pencil,
  Pin,
  RotateCcw,
  Share2,
  ShieldCheck,
  ShieldOff,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import { nip19 } from 'nostr-tools';
import { type ChangeEvent, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { ProfileLink } from '@/components/ProfileLink';
import { BlockDialog } from '@/components/chat/BlockControls';
import { ChatEndActions, ChatTools, ROW } from '@/components/chat/ChatActions';
import { ProfileHeader } from '@/components/social/ProfileHeader';
import { BuzzButton } from '@/components/chat/BuzzButton';
import { MuteDialog } from '@/components/chat/MuteDialog';
import { GroupMembers } from '@/components/chat/GroupMembers';
import { GroupLogRow, RightsDialog } from '@/components/chat/GroupRoles';
import { TopicsSection } from '@/components/chat/GroupTopics';
import { NewChatDialog } from '@/components/chat/NewChatDialog';
import { ProfileEmojiText, AuthorName, ConversationAvatar, ConversationTitle, UserAvatar } from '@/components/chat/UserAvatar';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetBody, SheetContent, SheetFooter, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ContactCheckDialog } from '@/components/chat/ContactCheckDialog';
import { ContactNoteDialog } from '@/components/social/ContactNoteDialog';
import { useContactNote } from '@/hooks/useContactNote';
import { useAuthor } from '@/hooks/useAuthor';
import { useBackDismiss } from '@/hooks/useBackDismiss';
import { useBlockActions, useIsBlocked } from '@/hooks/useBlockList';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { useUploadFile } from '@/hooks/useUploadFile';
import { chatPath } from '@/lib/chatPath';
import { conversationIdFromParticipants, jumpToMessage } from '@/lib/dm/conversation';
import { type Conversation, DM_KIND } from '@/lib/dm/types';
import { displayName } from '@/lib/format';
import type { GroupView } from '@/lib/groups/groups';
import { SLOW_OPTIONS, slowLabel } from '@/lib/groups/slowMode';
import { usePageShown } from '@/lib/pageShown';
import { cn } from '@/lib/utils';
import { sanitizeUrl } from '@/lib/sanitize';
import { BlobImage } from '@/components/media/BlobMedia';

import { madeWithOurClient } from '@/lib/clientTag';
import { t, tf } from '@/lib/i18n';
interface ProfileSheetProps {
  conversation: Conversation;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ProfileSheet({ conversation, open, onOpenChange }: ProfileSheetProps) {
  const shown = usePageShown();
  // Back closes the sheet and stays in the chat.
  useBackDismiss(open, () => onOpenChange(false));
  // A message picked in the shared gallery: shown once the sheet is out of the way.
  const jumpTo = useRef<string>(undefined);
  const close = () => onOpenChange(false);
  const jump = (id: string) => {
    jumpTo.current = id;
    close();
  };
  // A link in the sheet went to another page and the chat was put away: the sheet is drawn over
  // the whole window, so it goes too. Back to the chat brings it back as it was.
  if (!shown) return null;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {/* Focus the sheet itself, not its first button (that would show a focus frame on open),
          so focus does not stay on the chat hidden behind it. */}
      <SheetContent
        side="right"
        className="w-full gap-0 p-0 outline-none sm:max-w-md"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          const id = jumpTo.current;
          if (!id) return;
          jumpTo.current = undefined;
          event.preventDefault();
          jumpToMessage(id);
        }}
      >
        {conversation.group ? (
          <NostrGroupInfo conversation={conversation} group={conversation.group} onClose={close} onJump={jump} />
        ) : conversation.isGroup ? (
          <GroupInfo conversation={conversation} onNavigate={close} onJump={jump} />
        ) : (
          <PersonInfo pubkey={conversation.participants[0]} conversation={conversation} onClose={close} onJump={jump} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function ChatToggles({ conversation }: { conversation: Conversation }) {
  const { isMuted, toggleMute, isPinned, togglePin } = useDM();
  const [muteOpen, setMuteOpen] = useState(false);
  return (
    <div className="divide-y overflow-hidden rounded-xl border bg-card">
      {!conversation.isSelf && !conversation.importedFrom && (
        <label className={cn(ROW, 'cursor-pointer')}>
          <Bell className="size-5 text-muted-foreground" />
          <span className="flex-1">{t('Notifications')}</span>
          {/* Turning them off asks for how long; back on is one tap. */}
          <Switch checked={!isMuted(conversation.id)} onCheckedChange={(on) => (on ? toggleMute(conversation.id) : setMuteOpen(true))} />
        </label>
      )}
      <label className={cn(ROW, 'cursor-pointer')}>
        <Pin className="size-5 text-muted-foreground" />
        <span className="flex-1">{t('Pin chat to top')}</span>
        <Switch checked={isPinned(conversation.id)} onCheckedChange={() => togglePin(conversation.id)} />
      </label>
      <MuteDialog conversationId={conversation.id} open={muteOpen} onOpenChange={setMuteOpen} />
    </div>
  );
}

function PersonInfo({ pubkey, conversation, onClose, onJump }: {
  pubkey: string; conversation: Conversation; onClose: () => void; onJump: (messageId: string) => void;
}) {
  const author = useAuthor(pubkey);
  const own = useContactNote(pubkey);
  const [noting, setNoting] = useState(false);
  const [checking, setChecking] = useState(false);
  const name = conversation.isSelf ? t('Saved messages') : own?.name ?? displayName(pubkey, author.data?.metadata);
  const blocked = useIsBlocked(conversation.isSelf ? undefined : pubkey);
  const { unblock } = useBlockActions();
  const [confirmBlock, setConfirmBlock] = useState(false);
  // Their messages say which client wrote them; the newest ones decide.
  const usesClient = useMemo(() => {
    const theirs = conversation.messages.findLast((message) => message.pubkey === pubkey && (message.kind === DM_KIND.chat || message.kind === DM_KIND.file));
    return madeWithOurClient(theirs?.tags);
  }, [conversation.messages, pubkey]);

  return (
    <>
      <SheetHeader className="shrink-0 border-b pt-[max(1rem,env(safe-area-inset-top))] pe-14">
        <SheetTitle className="truncate" dir="auto"><ProfileEmojiText text={name} tags={author.data?.event?.tags} /></SheetTitle>
        <SheetDescription className="sr-only">{t('Profile and chat settings')}</SheetDescription>
      </SheetHeader>

      {/* No room around the body and no rail beside it: the banner runs edge to edge, and the scrollbar floats over the padded rows below. */}
      <SheetBody className="overlay-rail p-0">
        <ProfileHeader pubkey={pubkey} variant="sheet" usesClient={usesClient} />

        <div className="space-y-3 px-4 pt-6 pb-10 sm:px-5">
          <ChatToggles conversation={conversation} />

          <ChatTools conversation={conversation} onClose={onClose} onJump={onJump} />

          <div className="divide-y overflow-hidden rounded-xl border bg-card">
            <ProfileLink pubkey={pubkey} className={ROW}>
              <Newspaper className="size-5 text-muted-foreground" />
              <span className="flex-1">{t('Posts and full profile')}</span>
              <ChevronRight className="size-5 text-muted-foreground" />
            </ProfileLink>
            {!conversation.isSelf && (
              <button type="button" className={ROW} onClick={() => setNoting(true)}>
                <NotebookPen className="size-5 text-muted-foreground" />
                <span className="flex-1">{t('Nickname and note')}</span>
                <ChevronRight className="size-5 text-muted-foreground" />
              </button>
            )}
            {!conversation.isSelf && (
              <button type="button" className={ROW} onClick={() => setChecking(true)}>
                <ShieldCheck className={cn('size-5', own?.checked ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground')} />
                <span className="flex-1">{t('Contact check')}</span>
                {own?.checked && <span className="text-sm text-muted-foreground">{t('Checked')}</span>}
                <ChevronRight className="size-5 text-muted-foreground" />
              </button>
            )}
          </div>

          <ChatEndActions conversation={conversation} onClose={onClose}>
            {!conversation.isSelf &&
              (blocked ? (
                <button type="button" className={ROW} onClick={() => unblock(pubkey)}>
                  <ShieldCheck className="size-5 text-muted-foreground" />
                  <span className="flex-1">{t('Unblock')}</span>
                </button>
              ) : (
                <button type="button" className={cn(ROW, 'text-destructive')} onClick={() => setConfirmBlock(true)}>
                  <Ban className="size-5" />
                  <span className="flex-1">{t('Block')}</span>
                </button>
              ))}
          </ChatEndActions>
        </div>
      </SheetBody>
      {checking && <ContactCheckDialog pubkey={pubkey} name={name} onClose={() => setChecking(false)} />}
      {noting && <ContactNoteDialog pubkey={pubkey} onClose={() => setNoting(false)} />}
      {!conversation.isSelf && <BlockDialog pubkey={pubkey} open={confirmBlock} onOpenChange={setConfirmBlock} />}
    </>
  );
}

function GroupInfo({ conversation, onNavigate, onJump }: { conversation: Conversation; onNavigate: () => void; onJump: (messageId: string) => void }) {
  const { user } = useCurrentUser();
  const me = user?.pubkey ?? '';
  const members = [me, ...conversation.participants];
  const brought = conversation.importedFrom;

  return (
    <>
      <SheetHeader className="shrink-0 border-b pt-[max(1rem,env(safe-area-inset-top))] pe-14">
        <SheetTitle className="truncate font-display text-xl">
          <ConversationTitle conversation={conversation} />
        </SheetTitle>
        <SheetDescription>{brought ? tf('From {app}. Only on this device.', { app: brought }) : tf('{n} members', { n: members.length })}</SheetDescription>
      </SheetHeader>
      <SheetBody className="space-y-6 px-6 py-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <ConversationAvatar conversation={conversation} className="size-20" />
          {!brought && <BuzzButton conversationId={conversation.id} variant="large" className="mt-3 w-full" />}
        </div>
        {!brought && <section>
          <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('Members')}</h3>
          <ul className="space-y-1">
            {members.map((pubkey) => (
              <li key={pubkey}>
                <Link
                  to={chatPath(conversationIdFromParticipants([pubkey], me))}
                  onClick={onNavigate}
                  className="flex items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-accent"
                >
                  <UserAvatar pubkey={pubkey} className="size-10" />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    <AuthorName pubkey={pubkey} />
                    {pubkey === me && <span className="ms-1 text-muted-foreground">{t('(you)')}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>}
        <ChatToggles conversation={conversation} />
        <ChatTools conversation={conversation} onClose={onNavigate} onJump={onJump} />
        <ChatEndActions conversation={conversation} onClose={onNavigate} />
        {!brought && <p className="text-xs text-muted-foreground">{t('Changing members starts a new group.')}</p>}
      </SheetBody>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*                     nostr.buzz groups (with their own npub)                */
/* -------------------------------------------------------------------------- */

function NostrGroupInfo({ conversation, group, onClose, onJump }: {
  conversation: Conversation; group: GroupView; onClose: () => void; onJump: (messageId: string) => void;
}) {
  const { user } = useCurrentUser();
  const { addGroupMembers, removeGroupMember, leaveGroup, setGroupRights, setGroupMuted } = useDM();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [editOpen, setEditOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const [confirmLeave, setConfirmLeave] = useState(false);
  const me = user?.pubkey ?? '';
  const npub = nip19.npubEncode(group.id);
  const isFull = group.isAdmin && !group.removed && group.loaded;
  const canEdit = group.can.info && group.loaded;
  const canAdd = group.can.add && group.loaded;
  const canMute = group.can.mute && group.loaded;
  const [editingRights, setEditingRights] = useState<string>();
  const channel = group.channel !== undefined;

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(npub);
      toast({ title: t('Group ID copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  const run = (action: Promise<void>, failTitle: string) => {
    action.catch((error: unknown) =>
      toast({ title: failTitle, description: error instanceof Error ? error.message : undefined, variant: 'destructive' }),
    );
  };

  const remove = (pubkey: string) => run(removeGroupMember(group.id, pubkey), t('Could not remove'));

  return (
    <>
      <SheetHeader className="shrink-0 border-b pt-[max(1rem,env(safe-area-inset-top))] pe-14">
        <SheetTitle className="truncate font-display text-xl" dir="auto">
          {group.name}
        </SheetTitle>
        <SheetDescription>
          {group.channel !== undefined && <>{t('Channel')} · </>}
          {!!group.slow && !channel && <>{t('Slow mode')}: {t(slowLabel(group.slow))} · </>}
          {tf('{n} members', { n: group.members.length })}
        </SheetDescription>
      </SheetHeader>
      <SheetBody className="space-y-6 px-6 py-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <ConversationAvatar conversation={conversation} className="size-24" />
          {group.about && (
            <p dir="auto" className="text-sm whitespace-pre-wrap">
              {group.about}
            </p>
          )}
          {!group.readOnly && (
            <BuzzButton conversationId={conversation.id} variant="large" className="mt-3 w-full" />
          )}
          {canEdit && (
            <Button variant="outline" className="mt-2 h-11 w-full rounded-xl" onClick={() => setEditOpen(true)}>
              <Pencil /> {channel ? t('Edit channel') : t('Edit group')}
            </Button>
          )}
        </div>
        {group.removed && (
          <p className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{t('You\'re no longer in this group.')}</p>
        )}

        {!group.removed && <InviteLinkSection group={group} />}

        <section>
          <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{channel ? t('Channel ID') : t('Group ID')}</h3>
          <button
            type="button"
            onClick={() => void copyId()}
            className="flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-start transition-colors hover:bg-accent"
          >
            <span className="min-w-0 flex-1 font-mono text-xs break-all text-muted-foreground">{npub}</span>
            <Copy className="size-4 shrink-0" />
          </button>
        </section>

        {canEdit && <TopicsSection group={group} />}

        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('Members')}</h3>
            {canAdd && (
              <Button size="sm" variant="ghost" className="rounded-full" onClick={() => setAddOpen(true)}>
                <UserPlus /> {t('Add')}
              </Button>
            )}
          </div>
          <GroupMembers group={group} me={me}>
            {(pubkey) => (
              <>
                <Link
                  to={chatPath(conversationIdFromParticipants([pubkey], me))}
                  onClick={onClose}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-accent"
                >
                  <UserAvatar pubkey={pubkey} className="size-10" />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    <AuthorName pubkey={pubkey} />
                    {pubkey === me && <span className="ms-1 text-muted-foreground">{t('(you)')}</span>}
                  </span>
                  {group.staff.includes(pubkey) && <span className="text-xs text-muted-foreground">{t('admin')}</span>}
                  {group.muted[pubkey] !== undefined && <span className="text-xs text-destructive">{t('muted')}</span>}
                </Link>
                {pubkey !== me && (isFull || (canMute && !group.staff.includes(pubkey))) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground" aria-label={t('Member options')}>
                        <MoreVertical />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52" onCloseAutoFocus={(event) => event.preventDefault()}>
                      {isFull && (
                        <DropdownMenuItem onSelect={() => setEditingRights(pubkey)}>
                          <ShieldCheck /> {group.staff.includes(pubkey) ? t('Edit rights') : t('Make admin')}
                        </DropdownMenuItem>
                      )}
                      {isFull && group.staff.includes(pubkey) && (
                        <DropdownMenuItem onSelect={() => run(setGroupRights(group.id, pubkey, []), t('Could not update admin'))}>
                          <ShieldOff /> {t('Remove admin')}
                        </DropdownMenuItem>
                      )}
                      {!group.staff.includes(pubkey) &&
                        (group.muted[pubkey] !== undefined ? (
                          <DropdownMenuItem onSelect={() => run(setGroupMuted(group.id, pubkey, false), t('Could not unmute'))}>
                            <MessageSquare /> {t('Allow messages')}
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem onSelect={() => run(setGroupMuted(group.id, pubkey, true), t('Could not mute'))}>
                            <MessageSquareOff /> {t('Mute (no sending)')}
                          </DropdownMenuItem>
                        ))}
                      {isFull && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(pubkey)}>
                            <UserMinus /> {t('Remove from group')}
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </>
            )}
          </GroupMembers>
        </section>

        <GroupLogRow log={conversation.groupLog} />

        <ChatToggles conversation={conversation} />
        <ChatTools conversation={conversation} onClose={onClose} onJump={onJump} />
        <ChatEndActions conversation={conversation} onClose={onClose} />
      </SheetBody>
      <SheetFooter className="border-t">
        <Button variant="ghost" className="w-full rounded-xl text-destructive hover:text-destructive" onClick={() => setConfirmLeave(true)}>
          <LogOut /> {channel ? t('Leave channel') : t('Leave group')}
        </Button>
      </SheetFooter>

      {canEdit && <EditGroupDialog open={editOpen} onOpenChange={setEditOpen} group={group} />}
      <RightsDialog group={group} pubkey={editingRights} onClose={() => setEditingRights(undefined)} />
      {canAdd && (
        <NewChatDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          pick={{
            title: t('Add members'),
            confirmLabel: t('Add'),
            exclude: group.members,
            onConfirm: (pubkeys) => addGroupMembers(group.id, pubkeys),
          }}
        />
      )}

      <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Remove member?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>{t('They won\'t see new messages.')}</AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => removing && remove(removing)}
            >
              {t('Remove')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{channel ? t('Leave channel?') : t('Leave group?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>{t('You can be invited again.')}</AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                leaveGroup(group.id);
                onClose();
                // Replace, as Delete chat does: Back must not reopen the group just left.
                navigate('/', { replace: true });
              }}
            >
              {t('Leave')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function EditGroupDialog({ open, onOpenChange, group }: { open: boolean; onOpenChange: (open: boolean) => void; group: GroupView }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">{open && <EditGroupForm group={group} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function EditGroupForm({ group, onDone }: { group: GroupView; onDone: () => void }) {
  const { updateGroup } = useDM();
  const upload = useUploadFile();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(group.name);
  const [about, setAbout] = useState(group.about ?? '');
  const [picture, setPicture] = useState(group.picture ?? '');
  const [channel, setChannel] = useState(group.channel !== undefined);
  const [slow, setSlow] = useState(group.slow ?? 0);
  const [saving, setSaving] = useState(false);
  const preview = sanitizeUrl(picture);

  const onPickPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const [[, url]] = await upload.mutateAsync(file);
      setPicture(url);
    } catch (error) {
      toast({ title: t('Upload failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await updateGroup(group.id, {
        name,
        about: about.trim() || undefined,
        picture: sanitizeUrl(picture.trim()),
        channel: group.isAdmin ? channel : undefined,
        slow,
      });
      toast({ title: t('Saved') });
      onDone();
    } catch (error) {
      toast({ title: t('Could not save'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="font-display text-xl">{group.channel !== undefined ? t('Edit channel') : t('Edit group')}</DialogTitle>
        <DialogDescription>{t('Only members can see this.')}</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <div className="flex items-center gap-4">
          <div className="relative">
            {preview ? (
              <BlobImage src={preview} variant="avatar" lazy={false} className="size-20 rounded-full" imgClassName="size-full rounded-full object-cover" />
            ) : (
              <div className="flex size-20 items-center justify-center rounded-full bg-amber-300 text-stone-900">
                <Users className="size-9" />
              </div>
            )}
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              aria-label={t('Upload group photo')}
              className="absolute -end-1 -bottom-1 flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-background"
            >
              {upload.isPending ? <Loader2 className="size-4 animate-spin" /> : <Camera className="size-4" />}
            </button>
            <input ref={fileRef} type="file" accept="image/*,.heic,.heif" className="hidden" onChange={(event) => void onPickPhoto(event)} />
          </div>
          <div className="grid flex-1 gap-1.5">
            <Label htmlFor="group-name">{t('Name')}</Label>
            <Input id="group-name" value={name} onChange={(event) => setName(event.target.value)} dir="auto" maxLength={80} />
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="group-about">{t('Description')}</Label>
          <Textarea id="group-about" value={about} onChange={(event) => setAbout(event.target.value)} dir="auto" rows={3} maxLength={500} />
        </div>
        {group.isAdmin && <div className="flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
          <div className="min-w-0">
            <Label htmlFor="group-channel">{t('Only admins post')}</Label>
            <p className="text-xs text-muted-foreground">{t('Others read and react')}</p>
          </div>
          <Switch id="group-channel" checked={channel} onCheckedChange={setChannel} />
        </div>}
        {!channel && <div className="flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
          <div className="min-w-0">
            <Label htmlFor="group-slow">{t('Slow mode')}</Label>
            <p className="text-xs text-muted-foreground">{t('A pause between messages, not for admins')}</p>
          </div>
          <Select value={String(slow)} onValueChange={(value) => setSlow(Number(value))}>
            <SelectTrigger id="group-slow" className="shrink-0 pointer-coarse:h-11"><SelectValue>{t(slowLabel(slow))}</SelectValue></SelectTrigger>
            <SelectContent>
              {SLOW_OPTIONS.map(({ seconds, label }) => <SelectItem key={seconds} value={String(seconds)}>{t(label)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>}
      </DialogBody>

      <DialogFooter>
        <Button variant="ghost" onClick={onDone}>
          {t('Cancel')}
        </Button>
        <Button onClick={() => void save()} disabled={saving || upload.isPending || !name.trim()}>
          {saving && <Loader2 className="animate-spin" />} {t('Save')}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Any member can share a join link; admins can reset it so old links stop working. */
function InviteLinkSection({ group }: { group: GroupView }) {
  const { getInviteLink, resetInviteLink } = useDM();
  const { toast } = useToast();
  const [shown, setShown] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const link = shown ? getInviteLink(group.id) : undefined;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast({ title: t('Invite link copied') });
    } catch {
      toast({ title: t('Could not copy'), variant: 'destructive' });
    }
  };

  const reset = async () => {
    setResetting(true);
    try {
      await resetInviteLink(group.id);
      toast({ title: t('Invite link reset') });
    } catch (error) {
      toast({ title: t('Could not reset'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setResetting(false);
    }
  };

  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('Invite link')}</h3>
      {!link ? (
        <Button variant="outline" className="h-11 w-full rounded-xl" onClick={() => setShown(true)}>
          <Link2 /> {t('Create invite link')}
        </Button>
      ) : (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => void copy()}
            className="flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-start transition-colors hover:bg-accent"
          >
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{link}</span>
            <Copy className="size-4 shrink-0" />
          </button>
          <div className="flex gap-2">
            <Button className="h-10 flex-1 rounded-xl" onClick={() => void copy()}>
              <Copy /> {t('Copy')}
            </Button>
            {canShare && (
              <Button
                variant="outline"
                className="h-10 flex-1 rounded-xl"
                onClick={() => void navigator.share({ title: group.name, url: link }).catch(() => undefined)}
              >
                <Share2 /> {t('Share')}
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{t('Anyone with this link can join.')}</p>
          {group.isAdmin && (
            <Button
              variant="ghost"
              className="w-full rounded-xl text-destructive hover:text-destructive"
              disabled={resetting}
              onClick={() => setConfirmReset(true)}
            >
              {resetting ? <Loader2 className="animate-spin" /> : <RotateCcw />} {t('Reset link')}
            </Button>
          )}
        </div>
      )}

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Reset invite link?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>{t('Old links will stop working.')}</AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void reset()}>
              {t('Reset')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
