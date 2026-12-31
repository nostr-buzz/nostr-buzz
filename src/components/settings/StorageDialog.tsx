import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Captions, Images, Loader2, Lock } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { ConversationAvatar, ConversationTitle } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useDM } from '@/hooks/useDM';
import { cachedChatUsage, clearCachedChats } from '@/lib/dm/cache';
import { formatBytes } from '@/lib/format';
import { locale, t, tf } from '@/lib/i18n';
import { clearReusableFiles, type ReusableFiles, reusableFilesSize, totalUsage } from '@/lib/storageUsage';

const KEY = ['storage-usage'];

function FilesRow({ icon, label, size, busy, onClear }: { icon: ReactNode; label: string; size: number; busy: boolean; onClear: () => void }) {
  return (
    <div className="flex min-h-14 items-center gap-3 px-3 py-2">
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/15 text-amber-700 dark:text-amber-300 [&_svg]:size-5">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{label}</span>
        <span className="block text-sm text-muted-foreground tabular-nums">{formatBytes(size) || t('Empty')}</span>
      </span>
      <Button variant="outline" size="sm" className="pointer-coarse:h-11" aria-label={`${t('Clear')}: ${label}`} disabled={!size || busy} onClick={onClear}>{t('Clear')}</Button>
    </div>
  );
}

/** What the app keeps on this device, and a way to clear it part by part. Mounted while it is open. */
export function StorageDialog({ owner, onClose }: { owner: string; onClose: () => void }) {
  const { getConversation, isChatHidden } = useDM();
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const usage = useQuery({
    queryKey: [...KEY, owner],
    gcTime: 0,
    queryFn: async () => {
      const [total, pictures, speech, chats] = await Promise.all([totalUsage(), reusableFilesSize('pictures'), reusableFilesSize('speech'), cachedChatUsage(owner)]);
      return { total, pictures, speech, chats };
    },
  });

  const clearFiles = async (files: ReusableFiles) => {
    setBusy(true);
    try {
      await clearReusableFiles(files);
      await queryClient.invalidateQueries({ queryKey: KEY });
    } finally {
      setBusy(false);
    }
  };
  const clearChats = async () => {
    setBusy(true);
    await clearCachedChats(owner, chosen);
    // The open app still holds these messages: start again from what is left.
    window.location.reload();
  };

  const data = usage.data;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent flush className="gap-0 sm:max-w-md">
        <DialogHeader className="px-6 pt-6 pb-3">
          <DialogTitle>{t('Storage')}</DialogTitle>
          <DialogDescription>{data?.total ? tf('{size} on this device', { size: formatBytes(data.total) }) : t('On this device')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="px-3 pb-3">
          {!data ? (
            <div className="space-y-4 px-3 py-2">
              {[0, 1, 2, 3].map(row => (
                <div key={row} className="flex items-center gap-3"><Skeleton className="size-9 rounded-xl" /><Skeleton className="h-4 w-40" /></div>
              ))}
            </div>
          ) : (
            <>
              <FilesRow icon={<Images />} label={t('Saved pictures')} size={data.pictures} busy={busy} onClear={() => void clearFiles('pictures')} />
              <FilesRow icon={<Captions />} label={t('Speech to text')} size={data.speech} busy={busy} onClear={() => void clearFiles('speech')} />
              {data.chats.length > 0 && <h3 className="px-3 pt-4 pb-1 text-sm font-semibold text-muted-foreground">{t('Messages')}</h3>}
              {data.chats.map((chat) => {
                const conversation = getConversation(chat.conversationId);
                const hidden = isChatHidden(chat.conversationId);
                return (
                  <label key={chat.conversationId} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-accent/70">
                    <Checkbox checked={chosen.has(chat.conversationId)} onCheckedChange={(checked) => setChosen((current) => {
                      const next = new Set(current);
                      if (checked) next.add(chat.conversationId);
                      else next.delete(chat.conversationId);
                      return next;
                    })} />
                    {hidden
                      ? <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-muted"><Lock className="size-4" /></span>
                      : <ConversationAvatar conversation={conversation} className="size-9 shrink-0" />}
                    <span className="min-w-0 flex-1">
                      {hidden
                        ? <span className="block truncate font-medium">{t('Locked chat')}</span>
                        : <ConversationTitle conversation={conversation} className="block truncate font-medium" />}
                      <span className="block text-sm text-muted-foreground tabular-nums">
                        {tf('{n} messages', { n: chat.messages.toLocaleString(locale()) })} · {formatBytes(chat.bytes)}
                      </span>
                    </span>
                  </label>
                );
              })}
            </>
          )}
        </DialogBody>
        {chosen.size > 0 && (
          <DialogFooter className="items-center px-6 py-4 sm:justify-between">
            <p className="text-sm text-muted-foreground">{t('Reloads from relays. Very old messages may be gone.')}</p>
            <Button variant="destructive" className="shrink-0" disabled={busy} onClick={() => void clearChats()}>
              {busy && <Loader2 className="motion-safe:animate-spin" />}{t('Clear')}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
