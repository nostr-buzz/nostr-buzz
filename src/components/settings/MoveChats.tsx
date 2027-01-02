import { useQueryClient } from '@tanstack/react-query';
import { Bookmark, FileUp, FolderOpen, Import, Loader2, MessageSquareDashed } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { UserAvatar } from '@/components/chat/UserAvatar';
import { SettingInline } from '@/components/settings/SettingInline';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { cachedAuthor } from '@/lib/authorCache';
import { chatPath } from '@/lib/chatPath';
import { displayName } from '@/lib/format';
import { locale, t, tf } from '@/lib/i18n';
import { importedPerson } from '@/lib/move/imported';
import type { MovedChat, MovedExport } from '@/lib/move/types';

const number = (value: number) => value.toLocaleString(locale());
const filesIn = (chat: MovedChat) => chat.messages.filter(({ file }) => file).length;
const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString(locale(), { dateStyle: 'medium' });
/** In place of a person or a chat in the two choices. */
const NOBODY = '';
const OWN = '';

/** Brings chats exported from WhatsApp or Telegram to this device. */
export function MoveChats() {
  const { user } = useCurrentUser();
  const [open, setOpen] = useState(false);
  if (!user) return null;
  return (
    <div className="flex items-center justify-between gap-4 border-b px-4 py-3.5">
      <SettingInline label={t('Move from other apps')} description={t('Chats from WhatsApp and Telegram')} />
      <Button variant="outline" className="shrink-0" onClick={() => setOpen(true)}><Import /> {t('Import')}</Button>
      {open && <MoveDialog owner={user.pubkey} onClose={() => setOpen(false)} />}
    </div>
  );
}

function MoveDialog({ owner, onClose }: { owner: string; onClose: () => void }) {
  const { bringMessages, getMessage } = useDM();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [found, setFound] = useState<MovedExport>();
  const [reading, setReading] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [me, setMe] = useState(NOBODY);
  const [into, setInto] = useState(OWN);
  const [files, setFiles] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const running = useRef<AbortController>(undefined);
  useEffect(() => () => running.current?.abort(), []);

  const fail = (error: unknown) => toast({ title: t('Could not bring the chats'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });

  const read = async (list: FileList | null) => {
    const chosen = [...(list ?? [])];
    if (!chosen.length) return;
    setReading(true);
    try {
      const { readExport } = await import('@/lib/move/read');
      const result = await readExport(chosen);
      const [only] = result.chats;
      setFound(result);
      setPicked(new Set(result.chats.map(({ id }) => id)));
      setMe(only.me ?? NOBODY);
      setInto(only.saved ? owner : OWN);
    } catch (error) {
      fail(error);
    }
    setReading(false);
  };

  const chats = found?.chats.filter(({ id }) => picked.has(id)) ?? [];
  const single = found?.chats.length === 1 ? found.chats[0] : undefined;
  const fileCount = chats.reduce((sum, chat) => sum + filesIn(chat), 0);

  const bring = async () => {
    if (!found || !chats.length) return;
    const controller = new AbortController();
    running.current = controller;
    const total = files ? fileCount : 0;
    setProgress({ done: 0, total });
    let before = 0;
    let last: string | undefined;
    let added = 0;
    try {
      const [{ bringChat }, { dropMovedFiles }] = await Promise.all([import('@/lib/move/bring'), import('@/lib/move/files')]);
      // Photos of years should not be the first thing the browser clears when space runs low.
      await navigator.storage?.persist?.().catch(() => false);
      for (const chat of chats) {
        const { conversationId, messages } = await bringChat({
          owner, chat, open: found.open, files, here: getMessage, signal: controller.signal,
          me: single ? me || undefined : chat.me, into: single ? into || undefined : chat.saved ? owner : undefined,
          onProgress: (done) => setProgress({ done: before + done, total }),
        });
        try {
          await bringMessages(messages);
        } catch (error) {
          await dropMovedFiles(messages.flatMap(({ kind, content }) => kind === 15 ? [content] : []));
          throw error;
        }
        before += filesIn(chat);
        last = conversationId;
        added += messages.length;
      }
      toast(added ? { title: t('Chats brought'), description: tf('{n} messages', { n: number(added) }) } : { title: t('Everything was already here') });
      onClose();
      if (chats.length === 1 && last) navigate(chatPath(last));
    } catch (error) {
      if (!controller.signal.aborted) {
        setProgress(undefined);
        fail(error);
      }
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Move from other apps')}</DialogTitle>
          <DialogDescription>{t('They stay on this device. Nothing is sent.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {progress ? (
            <div className="space-y-3 py-6" role="status">
              <Progress value={progress.total ? (progress.done / progress.total) * 100 : undefined} aria-label={t('Bring chats')} />
              <p className="text-center text-sm text-muted-foreground tabular-nums">
                {progress.total ? tf('Bringing files: {done} of {total}', { done: number(progress.done), total: number(progress.total) }) : t('Getting ready…')}
              </p>
            </div>
          ) : !found ? (
            <>
              <Source name="WhatsApp" text={t('Open a chat, then Export chat in its menu.')} accept=".zip,.txt" busy={reading} onPick={read} />
              <Source name="Telegram" text={t('In Telegram Desktop: Export chat history, format JSON.')} accept=".json,.zip" folder busy={reading} onPick={read} />
              <p role="status" className="sr-only">{reading ? t('Reading…') : ''}</p>
            </>
          ) : single ? (
            <>
              <ChatLine chat={single} />
              <ChooseMe chat={single} value={me} onChange={setMe} />
              <ChooseChat chat={single} owner={owner} value={into} onChange={setInto} />
            </>
          ) : (
            <ul aria-label={t('Chats')} className="space-y-1">
              {found.chats.map((chat) => (
                <li key={chat.id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-accent/60">
                    <Checkbox checked={picked.has(chat.id)} className="size-5 rounded-md" onCheckedChange={(on) => setPicked((current) => {
                      const next = new Set(current);
                      if (on === true) next.add(chat.id);
                      else next.delete(chat.id);
                      return next;
                    })} />
                    <ChatLine chat={chat} plain />
                  </label>
                </li>
              ))}
            </ul>
          )}
          {found && !progress && fileCount > 0 && (
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-2xl border px-4 py-3">
              <span><span className="block font-medium">{t('Photos and files')}</span><span className="block text-sm text-muted-foreground">{number(fileCount)}</span></span>
              <Switch checked={files} onCheckedChange={setFiles} />
            </label>
          )}
        </DialogBody>
        {found && (
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>{t('Cancel')}</Button>
            {!progress && <Button disabled={!chats.length} onClick={() => void bring()}>{t('Bring chats')}</Button>}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** One app: how to get the file there, and the button that takes it. */
function Source({ name, text, accept, folder = false, busy, onPick }: {
  name: string; text: string; accept: string; folder?: boolean; busy: boolean; onPick: (files: FileList | null) => Promise<void>;
}) {
  const file = useRef<HTMLInputElement>(null);
  const directory = useRef<HTMLInputElement>(null);
  // Phones have no folders to pick.
  const [folders] = useState(() => folder && !window.matchMedia('(pointer: coarse)').matches);
  const take = (input: HTMLInputElement) => void onPick(input.files).finally(() => { input.value = ''; });
  return (
    <section className="space-y-3 rounded-2xl border p-4">
      <div className="space-y-1">
        <h3 className="font-semibold">{name}</h3>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {folders && <Button type="button" className="flex-1 rounded-full" disabled={busy} onClick={() => directory.current?.click()}>
          {busy ? <Loader2 className="motion-safe:animate-spin" /> : <FolderOpen />} {t('Choose folder')}
        </Button>}
        <Button type="button" variant={folders ? 'outline' : 'default'} className="flex-1 rounded-full" disabled={busy} onClick={() => file.current?.click()}>
          {busy && !folders ? <Loader2 className="motion-safe:animate-spin" /> : <FileUp />} {t('Choose file')}
        </Button>
      </div>
      <input ref={file} type="file" hidden accept={accept} aria-label={`${name}: ${t('Choose file')}`} onChange={(event) => take(event.currentTarget)} />
      {folders && <input ref={directory} type="file" hidden {...{ webkitdirectory: '' }} aria-label={`${name}: ${t('Choose folder')}`} onChange={(event) => take(event.currentTarget)} />}
    </section>
  );
}

function ChatLine({ chat, plain = false }: { chat: MovedChat; plain?: boolean }) {
  const { messages } = chat;
  const count = tf('{n} messages', { n: number(messages.length) });
  return (
    <div className={plain ? 'min-w-0 flex-1' : 'rounded-2xl border px-4 py-3'}>
      <p className="truncate font-semibold" dir="auto">{chat.saved ? t('Saved messages') : chat.title}</p>
      <p className="truncate text-sm text-muted-foreground">{count} · {day(messages[0].at)} – {day(messages[messages.length - 1].at)}</p>
    </div>
  );
}

function ChooseMe({ chat, value, onChange }: { chat: MovedChat; value: string; onChange: (id: string) => void }) {
  const options = [...chat.people.map(({ id, name }) => ({ value: id, label: name })), { value: NOBODY, label: t('None of them') }];
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{t('Which one is you?')}</p>
      <Combobox aria-label={t('Which one is you?')} value={value} options={options} onValueChange={onChange} className="w-full" />
    </div>
  );
}

/** A chat of its own, or the one with the same person here. A group has no such chat. */
function ChooseChat({ chat, owner, value, onChange }: { chat: MovedChat; owner: string; value: string; onChange: (id: string) => void }) {
  const { conversations } = useDM();
  const client = useQueryClient();
  const options = useMemo(() => [
    { value: OWN, label: t('A chat of its own'), description: t('To read, not to write in'), icon: <MessageSquareDashed /> },
    { value: owner, label: t('Saved messages'), icon: <Bookmark /> },
    ...(chat.people.length > 2 ? [] : conversations.filter((other) => !other.isGroup && !other.isSelf && !other.isRequest && importedPerson(other.id) === undefined).map(({ id }) => ({
      value: id, label: displayName(id, cachedAuthor(client, id)?.metadata), icon: <UserAvatar pubkey={id} className="size-5" />,
    }))),
  ], [chat.people.length, conversations, owner, client]);
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{t('Put it in')}</p>
      <Combobox aria-label={t('Put it in')} value={value} options={options} onValueChange={onChange} className="w-full" />
    </div>
  );
}
