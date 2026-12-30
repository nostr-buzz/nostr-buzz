import { Plus, RotateCcw } from 'lucide-react';

import { OrderList } from '@/components/social/OrderList';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useChatSettings } from '@/hooks/useChatSettings';
import { hiddenPages, navKey, type SocialNavItem, useSocialNav } from '@/hooks/useSocialNav';
import { t, tf } from '@/lib/i18n';

function PageName({ item }: { item: SocialNavItem }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3 text-sm font-medium">
      <item.icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <span dir="auto" className="truncate">{item.label}</span>
    </span>
  );
}

/** Puts the side menu in the person's own order, and takes pages out of it. */
export default function NavDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const { settings, updateSettings } = useChatSettings();
  const pages = useSocialNav().map((item) => ({ key: navKey(item), name: item.label, item }));
  const hidden = hiddenPages(settings.navHidden);
  const shown = pages.filter(({ key }) => !hidden.has(key));
  const others = pages.filter(({ key }) => hidden.has(key));
  const save = (keys: ReadonlySet<string>) => updateSettings({ navHidden: [...keys].join(',') });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Side menu')}</DialogTitle>
          <DialogDescription>{t('Pages you take out stay under More.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <OrderList items={shown} label={t('Shown')} render={({ item }) => <PageName item={item} />}
            onOrder={(items) => updateSettings({ navOrder: [...items, ...others].map(({ key }) => key).join(',') })}
            onRemove={({ key, item }) => item.pin ? updateSettings({ navPins: settings.navPins.filter(({ id }) => id !== item.pin) }) : save(new Set([...hidden, key]))} canRemove={({ key }) => key !== '/social'} />
          {others.length > 0 && <ul aria-label={t('Add')} className="divide-y px-3">
            {others.map(({ key, name, item }) => (
              <li key={key} className="flex min-h-14 items-center gap-3">
                <PageName item={item} />
                <Button type="button" variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11" aria-label={tf('Add {name}', { name })}
                  onClick={() => save(new Set([...hidden].filter((one) => one !== key)))}><Plus /> {t('Add')}</Button>
              </li>
            ))}
          </ul>}
          {(settings.navOrder || settings.navHidden) && <Button type="button" variant="ghost" className="w-full rounded-full" onClick={() => updateSettings({ navOrder: '', navHidden: '' })}><RotateCcw /> {t('Back to usual')}</Button>}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
