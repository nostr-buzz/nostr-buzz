import { Check, Folder, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { ConversationAvatar, ConversationTitle } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useDM } from '@/hooks/useDM';
import { MAX_FOLDER_NAME, MAX_FOLDERS } from '@/lib/dm/folders';
import { t } from '@/lib/i18n';

const ROW = 'flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-start transition-colors hover:bg-accent/70';

/** Make a folder, or change one: its name and the chats in it. Mounted while it is open. */
export function FolderDialog({ folderId, onClose }: { folderId?: string; onClose: () => void }) {
  const { conversations, folders, saveFolder, deleteFolder } = useDM();
  const folder = folders.find((item) => item.id === folderId);
  const [name, setName] = useState(folder?.name ?? '');
  const [chats, setChats] = useState<ReadonlySet<string>>(() => new Set(folder?.chats));
  const list = conversations.filter((conversation) => !conversation.isRequest);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent flush className="gap-0 sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader className="px-6 pt-6 pb-3">
          <DialogTitle>{folder ? t('Edit folder') : t('New folder')}</DialogTitle>
        </DialogHeader>
        <form className="contents" onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          saveFolder({ id: folder?.id ?? crypto.randomUUID(), name, chats: [...chats] });
          onClose();
        }}>
          <DialogBody className="px-3 pb-3">
            <div className="px-3 pb-3">
              <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={MAX_FOLDER_NAME} dir="auto" placeholder={t('Work, Family…')} aria-label={t('Folder name')} />
            </div>
            {list.map((conversation) => (
              <label key={conversation.id} className={ROW}>
                <Checkbox checked={chats.has(conversation.id)} onCheckedChange={(checked) => setChats((current) => {
                  const next = new Set(current);
                  if (checked) next.add(conversation.id);
                  else next.delete(conversation.id);
                  return next;
                })} />
                <ConversationAvatar conversation={conversation} className="size-9 shrink-0" />
                <ConversationTitle conversation={conversation} className="min-w-0 flex-1 truncate font-medium" />
              </label>
            ))}
          </DialogBody>
          <DialogFooter className="px-6 py-4">
            {folder && (
              <Button type="button" variant="ghost" className="text-destructive sm:me-auto" onClick={() => { deleteFolder(folder.id); onClose(); }}>
                <Trash2 /> {t('Delete folder')}
              </Button>
            )}
            <Button type="submit" disabled={!name.trim()}>{t('Save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Which folders one chat is in. Mounted while it is open. */
export function ChatFoldersDialog({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const { folders, saveFolder } = useDM();
  const [name, setName] = useState('');
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent flush className="gap-0 sm:max-w-xs" aria-describedby={undefined}>
        <DialogHeader className="px-6 pt-6 pb-3">
          <DialogTitle>{t('Folders')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="px-3 pb-4">
          {folders.map((folder) => {
            const inside = folder.chats.includes(conversationId);
            return (
              <button key={folder.id} type="button" aria-pressed={inside} className={`${ROW} focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none`}
                onClick={() => saveFolder({ ...folder, chats: inside ? folder.chats.filter((id) => id !== conversationId) : [...folder.chats, conversationId] })}>
                <Folder aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                <span dir="auto" className="min-w-0 flex-1 truncate font-medium">{folder.name}</span>
                {inside && <Check aria-hidden="true" className="size-5 shrink-0" />}
              </button>
            );
          })}
          {folders.length < MAX_FOLDERS && (
            <form className="flex gap-2 px-3 pt-2" onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim()) return;
              saveFolder({ id: crypto.randomUUID(), name, chats: [conversationId] });
              setName('');
            }}>
              <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={MAX_FOLDER_NAME} dir="auto" placeholder={t('New folder')} aria-label={t('Folder name')} />
              <Button type="submit" size="icon" className="shrink-0" aria-label={t('Add')} disabled={!name.trim()}><Plus /></Button>
            </form>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
