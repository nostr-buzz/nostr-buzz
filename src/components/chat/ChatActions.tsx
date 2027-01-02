import { Archive, ArchiveRestore, Bell, ChevronRight, Download, Images, Loader2, Lock, LockOpen, Presentation, ShieldCheck, Timer, Trash2 } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ChatEncryptionDialog, EncryptionModeName } from '@/components/chat/ChatEncryptionMenu';
import { ChatAlertsDialog } from '@/components/chat/ChatAlertsDialog';
import { DisappearingDialog } from '@/components/chat/DisappearingDialog';
import { SharedGallery } from '@/components/chat/SharedGallery';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useIsBlocked } from '@/hooks/useBlockList';
import { useChatExport } from '@/hooks/useChatExport';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useLockChat } from '@/hooks/useLockChat';
import { useToast } from '@/hooks/useToast';
import { unlockChat } from '@/lib/appLock';
import { alertsLabel } from '@/lib/dm/chatAlerts';
import { timerLabel } from '@/lib/dm/disappearing';
import type { Conversation } from '@/lib/dm/types';
import { t } from '@/lib/i18n';
import { createMeeting, meetingError, meetingPath } from '@/lib/meetings/api';
import { cn } from '@/lib/utils';

/** One row of the chat info sheet's lists. */
export const ROW = 'flex w-full items-center gap-3 px-4 py-3 text-start text-[15px] font-medium transition-colors hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none disabled:opacity-60';

const ICON = 'size-5 shrink-0 text-muted-foreground';

function Value({ children }: { children: ReactNode }) {
  return <span className="max-w-[45%] truncate text-sm font-normal text-muted-foreground">{children}</span>;
}

/** The other person in a one to one chat, if this is one. */
function otherPerson(conversation: Conversation): string | undefined {
  return !conversation.isGroup && !conversation.isSelf ? conversation.participants[0] : undefined;
}

/**
 * What can be done with a chat from its info sheet: its shared media, how it is encrypted,
 * the disappearing timer, a meeting and an export. `onJump` closes the sheet and shows a
 * message picked in the gallery; `onClose` closes the sheet.
 */
export function ChatTools({ conversation, onClose, onJump }: {
  conversation: Conversation;
  onClose: () => void;
  onJump: (messageId: string) => void;
}) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useCurrentUser();
  const { usesBasicSecurity, canEncrypt, canSendBasic, sendText, chatAlerts } = useDM();
  const { exportChat } = useChatExport();
  const [open, setOpen] = useState<'gallery' | 'encryption' | 'timer' | 'alerts' | null>(null);
  const [startingMeeting, setStartingMeeting] = useState(false);
  const galleryRow = useRef<HTMLButtonElement>(null);
  const other = otherPerson(conversation);
  const blocked = useIsBlocked(other);
  const basic = usesBasicSecurity(conversation.id);
  const canSetTimer = !conversation.importedFrom && !basic && canEncrypt && !conversation.group?.readOnly;
  const canPost = !!user && !conversation.importedFrom && !conversation.isSelf && !blocked && !conversation.group?.readOnly &&
    (basic ? canSendBasic : canEncrypt);

  // A new room with a link nobody can guess; the link goes into this chat, then the room opens.
  const startMeeting = async () => {
    if (!user || startingMeeting) return;
    setStartingMeeting(true);
    try {
      const slug = `chat-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
      const info = await createMeeting(slug, t('Meeting'), '', user, AbortSignal.timeout(20_000));
      await sendText(conversation.id, window.location.origin + meetingPath(info.slug));
      onClose();
      void navigate(meetingPath(info.slug));
    } catch (reason) {
      toast({ title: t('Could not start the meeting'), description: meetingError(reason), variant: 'destructive' });
    } finally {
      setStartingMeeting(false);
    }
  };

  return (
    <>
      <div className="divide-y overflow-hidden rounded-xl border bg-card">
        <button ref={galleryRow} type="button" className={ROW} onClick={() => setOpen('gallery')}>
          <Images className={ICON} />
          <span className="flex-1">{t('Shared gallery')}</span>
          <ChevronRight className={ICON} />
        </button>
        {other && !blocked && (
          <button type="button" className={ROW} onClick={() => setOpen('encryption')}>
            <ShieldCheck className={ICON} />
            <span className="flex-1">{t('Encryption')}</span>
            <Value><EncryptionModeName conversationId={conversation.id} /></Value>
            <ChevronRight className={ICON} />
          </button>
        )}
        {!conversation.isSelf && !conversation.importedFrom && !blocked && (
          <button type="button" className={ROW} onClick={() => setOpen('alerts')}>
            <Bell className={ICON} />
            <span className="flex-1">{t('Alerts')}</span>
            <Value>{alertsLabel(chatAlerts(conversation.id))}</Value>
            <ChevronRight className={ICON} />
          </button>
        )}
        {canSetTimer && (
          <button type="button" className={ROW} onClick={() => setOpen('timer')}>
            <Timer className={ICON} />
            <span className="flex-1">{t('Disappearing messages')}</span>
            <Value>{t(timerLabel(conversation.disappearAfter))}</Value>
            <ChevronRight className={ICON} />
          </button>
        )}
        {canPost && (
          <button type="button" className={ROW} disabled={startingMeeting} onClick={() => void startMeeting()}>
            {startingMeeting ? <Loader2 className={cn(ICON, 'animate-spin')} /> : <Presentation className={ICON} />}
            <span className="flex-1">{t('Start a meeting')}</span>
          </button>
        )}
        {conversation.messages.length > 0 && (
          <button type="button" className={ROW} onClick={() => void exportChat(conversation)}>
            <Download className={ICON} />
            <span className="flex-1">{t('Export chat')}</span>
          </button>
        )}
      </div>

      {open === 'gallery' && (
        <SharedGallery conversation={conversation} blocked={blocked} onClose={() => setOpen(null)}
          onReturnFocus={(id) => (id ? onJump(id) : galleryRow.current?.focus({ preventScroll: true }))} />
      )}
      {other && !blocked && (
        <ChatEncryptionDialog conversationId={conversation.id} open={open === 'encryption'} onOpenChange={(next) => setOpen(next ? 'encryption' : null)} />
      )}
      <ChatAlertsDialog conversation={conversation} open={open === 'alerts'} onOpenChange={(next) => setOpen(next ? 'alerts' : null)} />
      <DisappearingDialog conversation={conversation} open={open === 'timer'} onOpenChange={(next) => setOpen(next ? 'timer' : null)} />
    </>
  );
}

/**
 * Putting a chat away: archive it or delete it from this device. `children` adds rows to the
 * same list (Block, for a person).
 */
export function ChatEndActions({ conversation, onClose, children }: {
  conversation: Conversation;
  onClose: () => void;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const { user } = useCurrentUser();
  const { isArchived, toggleArchive, isChatLocked } = useDM();
  const { lock, dialog: lockDialog } = useLockChat();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const archived = isArchived(conversation.id);
  const locked = isChatLocked(conversation.id);
  const canArchive = conversation.messages.length > 0 || !!conversation.group;
  // nostr.buzz groups are left instead (Leave group).
  const canDelete = !conversation.group && conversation.messages.length > 0;
  if (!canArchive && !canDelete && !children) return null;

  return (
    <>
      <div className="divide-y overflow-hidden rounded-xl border bg-card">
        {canArchive && (
          <button type="button" className={ROW} onClick={() => toggleArchive(conversation.id)}>
            {archived ? <ArchiveRestore className={ICON} /> : <Archive className={ICON} />}
            <span className="flex-1">{archived ? t('Unarchive') : t('Archive chat')}</span>
          </button>
        )}
        {canArchive && user && (
          <button type="button" className={ROW} onClick={() => (locked ? unlockChat(user.pubkey, conversation.id) : lock(conversation.id))}>
            {locked ? <LockOpen className={ICON} /> : <Lock className={ICON} />}
            <span className="flex-1">{locked ? t('Unlock chat') : t('Lock chat')}</span>
          </button>
        )}
        {canDelete && (
          <button type="button" className={cn(ROW, 'text-destructive')} onClick={() => setConfirmDelete(true)}>
            <Trash2 className="size-5 shrink-0" />
            <span className="flex-1">{t('Delete chat')}</span>
          </button>
        )}
        {children}
      </div>

      {lockDialog}
      <DeleteChatDialog conversationId={conversation.id} open={confirmDelete} onOpenChange={setConfirmDelete}
        onDeleted={() => {
          onClose();
          // Replace, so Back cannot return to the chat that was just deleted.
          navigate('/', { replace: true });
        }} />
    </>
  );
}

/** Asks before a chat is deleted from this device. The info sheet and the chat list both use it. */
export function DeleteChatDialog({ conversationId, open, onOpenChange, onDeleted }: {
  conversationId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const { deleteChat } = useDM();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Delete this chat?')}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>
          <AlertDialogDescription>{t('Removed from this device only. New messages will show up again.')}</AlertDialogDescription>
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={() => {
              deleteChat(conversationId);
              onDeleted();
            }}
          >
            {t('Delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
