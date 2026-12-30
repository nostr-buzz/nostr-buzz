import { Hash, Loader2, MoreVertical, Pencil, Plus, SmilePlus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { EmojiPicker } from '@/components/chat/EmojiPicker';
import {
  AlertDialog, AlertDialogAction, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import { oneEmoji } from '@/lib/dm/conversation';
import type { GroupView } from '@/lib/groups/groups';
import { GENERAL, type GroupTopic, MAX_TOPIC_NAME, MAX_TOPICS, newTopicId } from '@/lib/groups/topics';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** A topic's emoji, or a # when it has none. */
export function TopicIcon({ topic, className }: { topic: GroupTopic; className?: string }) {
  const emoji = oneEmoji(topic.icon);
  return (
    <span aria-hidden="true" className={cn('flex shrink-0 items-center justify-center rounded-full leading-none', className)}>
      {emoji ?? <Hash className="size-4 opacity-70" />}
    </span>
  );
}

const PILL = 'relative inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full text-sm font-medium transition-colors after:absolute after:-inset-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none pointer-coarse:h-10 pointer-coarse:text-[15px]';
const REST = 'bg-muted text-foreground hover:bg-accent hover:text-accent-foreground';

/** The group's topics above its messages. One is always open; the others show what is new there. */
export function TopicBar({ group, unread, topic, onChoose }: {
  group: GroupView;
  unread?: ReadonlyMap<string, { count: number; mentions: number }>;
  topic: string;
  onChoose: (topic: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const open = useRef<HTMLButtonElement>(null);
  // A topic opened from a notification or a search may be past the edge.
  useEffect(() => { open.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [topic]);

  return (
    <div className="z-[5] shrink-0 border-b bg-background/85 backdrop-blur-md">
      <ScrollArea axis="x">
        <div role="group" aria-label={t('Topics')} className="flex w-max items-center gap-2 px-3 py-2 md:px-4">
          {[undefined, ...group.topics].map((item) => {
            const id = item?.id ?? GENERAL;
            const { count, mentions } = unread?.get(id) ?? { count: 0, mentions: 0 };
            const active = id === topic;
            return (
              <button key={id} ref={active ? open : undefined} type="button" aria-pressed={active} onClick={() => onChoose(id)}
                className={cn(PILL, 'max-w-60 scroll-mx-4 px-3 pointer-coarse:px-4', active ? 'bg-primary text-primary-foreground' : REST)}>
                {item && <TopicIcon topic={item} />}
                <bdi className="min-w-0 truncate">{item ? item.name : t('General')}</bdi>
                {count > 0 && !active && (
                  <span className="min-w-5 rounded-full bg-primary px-1.5 text-center text-xs leading-5 font-bold text-primary-foreground">
                    <span aria-hidden="true">{mentions > 0 && '@'}{count > 99 ? '99+' : count}</span>
                    <span className="sr-only">{tf('{n} unread', { n: count })}</span>
                  </span>
                )}
              </button>
            );
          })}
          {group.isAdmin && !group.removed && group.topics.length < MAX_TOPICS && (
            <button type="button" className={cn(PILL, REST, 'aspect-square')} aria-label={t('New topic')} title={t('New topic')} onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" className="size-4 pointer-coarse:size-5" />
            </button>
          )}
        </div>
      </ScrollArea>
      <TopicDialog group={group} open={adding} onClose={() => setAdding(false)} onAdded={onChoose} />
    </div>
  );
}

/** The topics in the group's info, where admins change them. */
export function TopicsSection({ group }: { group: GroupView }) {
  const { changeGroupTopics } = useDM();
  const { toast } = useToast();
  const [editing, setEditing] = useState<{ topic?: GroupTopic }>();
  const [removing, setRemoving] = useState<GroupTopic>();

  const remove = (topic: GroupTopic) => {
    changeGroupTopics(group.id, (topics) => topics.filter(({ id }) => id !== topic.id)).catch((error: unknown) =>
      toast({ title: t('Could not delete'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }));
  };

  return (
    <section aria-label={t('Topics')}>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('Topics')}</h3>
        {group.topics.length < MAX_TOPICS && (
          <Button size="sm" variant="ghost" className="rounded-full" onClick={() => setEditing({})}>
            <Plus /> {t('New topic')}
          </Button>
        )}
      </div>
      {group.topics.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('A separate thread for each subject.')}</p>
      ) : (
        <ul className="space-y-1">
          {group.topics.map((topic) => (
            <li key={topic.id} className="flex min-h-11 items-center gap-3 ps-2">
              <TopicIcon topic={topic} className="size-10 bg-muted text-xl" />
              <bdi className="min-w-0 flex-1 truncate font-medium">{topic.name}</bdi>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground pointer-coarse:size-11" aria-label={tf('Options for {name}', { name: topic.name })}>
                    <MoreVertical />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44" onCloseAutoFocus={(event) => event.preventDefault()}>
                  <DropdownMenuItem onSelect={() => setEditing({ topic })}><Pencil /> {t('Edit')}</DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(topic)}><Trash2 /> {t('Delete')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      <TopicDialog group={group} topic={editing?.topic} open={!!editing} onClose={() => setEditing(undefined)} />

      <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Delete topic?')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>{t('Its messages move to General.')}</AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => removing && remove(removing)}>
              {t('Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function TopicDialog({ group, topic, open, onClose, onAdded }: {
  group: GroupView; topic?: GroupTopic; open: boolean; onClose: () => void; onAdded?: (id: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">{open && <TopicForm group={group} topic={topic} onClose={onClose} onAdded={onAdded} />}</DialogContent>
    </Dialog>
  );
}

function TopicForm({ group, topic, onClose, onAdded }: { group: GroupView; topic?: GroupTopic; onClose: () => void; onAdded?: (id: string) => void }) {
  const { changeGroupTopics } = useDM();
  const { toast } = useToast();
  const [name, setName] = useState(topic?.name ?? '');
  const [icon, setIcon] = useState(oneEmoji(topic?.icon));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const next: GroupTopic = { id: topic?.id ?? newTopicId(), name: name.trim().slice(0, MAX_TOPIC_NAME), icon };
    if (!next.name) return;
    setSaving(true);
    try {
      await changeGroupTopics(group.id, (topics) => (topic ? topics.map((item) => (item.id === topic.id ? next : item)) : [...topics, next]));
      onClose();
      if (!topic) onAdded?.(next.id);
    } catch (error) {
      toast({ title: t('Could not save'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      setSaving(false);
    }
  };

  return (
    <form className="contents" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <DialogHeader>
        <DialogTitle className="font-display text-xl">{topic ? t('Edit topic') : t('New topic')}</DialogTitle>
        <DialogDescription>{t('Only members can see this.')}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <Label htmlFor="topic-name">{t('Name')}</Label>
        <div className="mt-1.5 flex items-center gap-2">
          <EmojiPicker onSelect={(emoji, custom) => { const one = custom ? undefined : oneEmoji(emoji); if (one) setIcon(one); }}>
            <Button type="button" variant="outline" size="icon" className="size-11 shrink-0 rounded-xl text-xl" aria-label={t('Choose an emoji')}>
              {icon ?? <SmilePlus className="size-5 text-muted-foreground" />}
            </Button>
          </EmojiPicker>
          <Input id="topic-name" value={name} onChange={(event) => setName(event.target.value)} dir="auto" maxLength={MAX_TOPIC_NAME} autoComplete="off" className="h-11" />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
        <Button type="submit" disabled={saving || !name.trim()}>
          {saving && <Loader2 className="animate-spin" />} {topic ? t('Save') : t('Add')}
        </Button>
      </DialogFooter>
    </form>
  );
}
