import { Loader2, Plus } from 'lucide-react';
import { useState } from 'react';

import { FeedEditor } from '@/components/social/FeedEditor';
import { OrderList } from '@/components/social/OrderList';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useProfileTabs } from '@/hooks/useProfileTabs';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { EMPTY_FEED, feedForm, feedJson, MAX_PROFILE_TABS, type ProfileTab, readFeedFilter } from '@/lib/social/feedFilter';

/** One's own tabs on the profile: add, change, order and remove them. Visitors see them in this order. */
export function ProfileTabsDialog({ pubkey, onClose }: { pubkey: string; onClose: () => void }) {
  const { tabs, save, isLoading } = useProfileTabs(pubkey);
  const { toast } = useToast();
  const [editing, setEditing] = useState<ProfileTab | 'new' | undefined>();
  const keep = (change: (tabs: ProfileTab[]) => ProfileTab[]) => save.mutate(change, {
    onError: (error) => toast({ title: t('Could not save'), description: error.message, variant: 'destructive' }),
  });
  const items = tabs.map((tab) => ({ ...tab, key: tab.label, name: tab.label }));
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('Profile tabs')}</DialogTitle>
            <DialogDescription>{t('Everyone who visits your profile sees them.')}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {items.length > 0 ? (
              <OrderList items={items} label={t('Profile tabs')} disabled={save.isPending}
                render={({ label }) => <span dir="auto" className="min-w-0 flex-1 truncate font-medium">{label}</span>}
                onOrder={(next) => {
                  const order = next.map(({ label }) => label);
                  // A tab added elsewhere meanwhile goes last.
                  const place = ({ label }: ProfileTab) => order.includes(label) ? order.indexOf(label) : order.length;
                  keep((now) => [...now].sort((a, b) => place(a) - place(b)));
                }}
                canEdit={(tab) => !!feedForm(tab.filter)}
                onEdit={(tab) => setEditing(tab)}
                onRemove={(tab) => keep((now) => now.filter(({ label }) => label !== tab.label))} />
            ) : !isLoading && <p className="rounded-2xl border border-dashed px-6 py-10 text-center text-muted-foreground">{t('No tabs of your own yet.')}</p>}
            <Button type="button" className="w-full rounded-full" disabled={isLoading || save.isPending || tabs.length >= MAX_PROFILE_TABS} onClick={() => setEditing('new')}>
              {save.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Plus />} {t('New tab')}
            </Button>
          </DialogBody>
        </DialogContent>
      </Dialog>
      {editing && (
        <FeedEditor
          title={editing === 'new' ? t('New tab') : t('Edit tab')}
          name={editing === 'new' ? '' : editing.label}
          form={(editing !== 'new' && feedForm(editing.filter)) || EMPTY_FEED}
          taken={tabs.map(({ label }) => label)}
          onSave={async (label, form) => {
            const json = feedJson(form);
            const tab: ProfileTab = { label, json, filter: readFeedFilter(json)! };
            const old = editing === 'new' ? undefined : editing.label;
            await save.mutateAsync((now) => now.some((other) => other.label === old) ? now.map((other) => other.label === old ? tab : other) : [...now.filter((other) => other.label !== label), tab]);
          }}
          onClose={() => setEditing(undefined)}
        />
      )}
    </>
  );
}
