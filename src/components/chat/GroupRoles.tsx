import { History, Loader2 } from 'lucide-react';
import { useId, useState } from 'react';

import { ProfileLink } from '@/components/ProfileLink';
import { RelativeTime } from '@/components/RelativeTime';
import { AuthorName, UserAvatar } from '@/components/chat/UserAvatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useDM } from '@/hooks/useDM';
import { useToast } from '@/hooks/useToast';
import type { GroupView } from '@/lib/groups/groups';
import { type LogEntry, type Right, RIGHTS } from '@/lib/groups/roles';
import { slowLabel } from '@/lib/groups/slowMode';
import { t } from '@/lib/i18n';

const rightLabel = (right: Right): string => ({
  delete: t('Delete messages'),
  pin: t('Pin messages'),
  mute: t('Mute people'),
  add: t('Add people'),
  info: t('Edit info and topics'),
})[right];

/** Choose what an admin can do. Open while `pubkey` is set. */
export function RightsDialog({ group, pubkey, onClose }: { group: GroupView; pubkey?: string; onClose: () => void }) {
  return (
    <Dialog open={!!pubkey} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">{pubkey && <RightsForm key={pubkey} group={group} pubkey={pubkey} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function RightsForm({ group, pubkey, onClose }: { group: GroupView; pubkey: string; onClose: () => void }) {
  const { setGroupRights } = useDM();
  const { toast } = useToast();
  const id = useId();
  const isStaff = group.staff.includes(pubkey);
  const [full, setFull] = useState(group.admins.includes(pubkey));
  // Someone new starts with looking after the messages.
  const [rights, setRights] = useState<Right[]>(() => (isStaff && !full ? RIGHTS.filter((right) => group.roles[pubkey]?.includes(right)) : ['delete', 'pin', 'mute']));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await setGroupRights(group.id, pubkey, full ? 'all' : rights);
      onClose();
    } catch (error) {
      toast({ title: t('Could not save'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      setSaving(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="font-display text-xl">{t('Admin rights')}</DialogTitle>
        <DialogDescription><AuthorName pubkey={pubkey} /></DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <div className="flex min-h-14 items-center justify-between gap-4 rounded-xl border px-4 py-3">
          <div className="min-w-0">
            <Label htmlFor={`${id}-all`}>{t('Full admin')}</Label>
            <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t('Everything, with admins and removals')}</p>
          </div>
          <Switch id={`${id}-all`} aria-describedby={`${id}-hint`} checked={full} onCheckedChange={setFull} />
        </div>
        <div className="divide-y rounded-xl border">
          {RIGHTS.map((right) => (
            <div key={right} className="flex min-h-12 items-center justify-between gap-4 px-4 py-2">
              <Label htmlFor={`${id}-${right}`}>{rightLabel(right)}</Label>
              <Switch id={`${id}-${right}`} checked={full || rights.includes(right)} disabled={full}
                onCheckedChange={(on) => setRights((current) => RIGHTS.filter((one) => (one === right ? on : current.includes(one))))} />
            </div>
          ))}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
        <Button onClick={() => void save()} disabled={saving || (!full && rights.length === 0)}>
          {saving && <Loader2 className="animate-spin" />} {t('Save')}
        </Button>
      </DialogFooter>
    </>
  );
}

/** What happened, without who did it. The people it was about follow. */
function actionLabel({ action }: LogEntry): string {
  switch (action.do) {
    case 'join': return t('Joined with a link');
    case 'delete': return t('Deleted a message');
    case 'mute': return t('Muted');
    case 'unmute': return t('Unmuted');
    case 'pin': return t('Pinned a message');
    case 'unpin': return t('Unpinned a message');
    case 'topics': return t('Changed the topics');
    case 'add': return t('Added');
    case 'remove': return t('Removed');
    case 'channel': return action.on ? t('Only admins post now') : t('Everyone can post now');
    case 'link': return t('Reset the invite link');
    case 'role': return !action.rights?.length ? t('No longer an admin') : action.rights === 'all' ? t('Made a full admin') : t('Admin rights changed');
    case 'info': {
      const parts = [
        action.name !== undefined && t('Name'),
        action.about !== undefined && t('Description'),
        action.picture !== undefined && t('Photo'),
        action.slow !== undefined && `${t('Slow mode')} (${t(slowLabel(action.slow))})`,
      ].filter((part) => part !== false);
      return `${t('Changed')}: ${parts.join(', ')}`;
    }
  }
}

/** Names shown for one entry; the rest are counted. */
const NAMES = 3;

function Entry({ entry }: { entry: LogEntry }) {
  const { action, by, at } = entry;
  const who = action.who ?? [];
  const rights = action.do === 'role' && Array.isArray(action.rights) ? RIGHTS.filter((right) => action.rights?.includes(right)) : [];
  return (
    <li className="flex gap-3 py-3">
      <ProfileLink pubkey={by} className="size-10 shrink-0 rounded-full" aria-label={t('Open profile')}>
        <UserAvatar pubkey={by} className="size-10" />
      </ProfileLink>
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline justify-between gap-3">
          <AuthorName pubkey={by} className="min-w-0 truncate font-semibold" />
          <RelativeTime seconds={at} compact className="shrink-0 text-xs text-muted-foreground" />
        </p>
        <p className="text-sm wrap-anywhere">
          {actionLabel(entry)}
          {who.length > 0 && ': '}
          {who.slice(0, NAMES).map((pubkey, index) => (
            <span key={pubkey}>{index > 0 && ', '}<bdi className="font-medium"><AuthorName pubkey={pubkey} /></bdi></span>
          ))}
          {who.length > NAMES && ` +${who.length - NAMES}`}
        </p>
        {action.do === 'info' && action.name && <p className="text-sm text-muted-foreground"><bdi>{action.name}</bdi></p>}
        {rights.length > 0 && <p className="text-xs text-muted-foreground">{rights.map(rightLabel).join(' · ')}</p>}
      </div>
    </li>
  );
}

/** Opens the list of what changed in the group and who did it. Every member can see it. */
export function GroupLogRow({ log = [] }: { log?: LogEntry[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" className="h-11 w-full rounded-xl" onClick={() => setOpen(true)}><History /> {t('Group log')}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-xl">{t('Group log')}</DialogTitle>
            <DialogDescription>{t('Only members can see this.')}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {log.length === 0
              ? <p className="rounded-xl border border-dashed px-6 py-10 text-center text-muted-foreground">{t('No changes yet.')}</p>
              : <ol className="divide-y">{log.map((entry) => <Entry key={entry.id} entry={entry} />)}</ol>}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
