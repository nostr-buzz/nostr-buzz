import { Check, Plus, Rss } from 'lucide-react';

import { BlobImage } from '@/components/media/BlobMedia';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFeedServices } from '@/hooks/useDvmFeeds';
import { t, tf } from '@/lib/i18n';
import { type FeedService, MAX_SAVED_FEEDS } from '@/lib/social/dvmFeeds';

function FeedGlyph() {
  return (
    <span aria-hidden="true" className="grid size-full place-items-center rounded-xl bg-primary/10 text-primary">
      <Rss className="size-5" />
    </span>
  );
}

function FeedRow({ service, added, full, onToggle }: { service: FeedService; added: boolean; full: boolean; onToggle: () => void }) {
  return (
    <li className="flex items-center gap-3 py-3">
      <div className="size-11 shrink-0 overflow-hidden rounded-xl">
        {service.picture
          ? <BlobImage src={service.picture} variant="avatar" className="size-full rounded-xl bg-muted" imgClassName="size-full object-cover" fallback={<FeedGlyph />} />
          : <FeedGlyph />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-2 font-semibold" dir="auto">
          <span className="truncate">{service.name}</span>
          {service.personalized && (
            <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{t('For you')}</span>
          )}
          {service.paid && (
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{t('Paid')}</span>
          )}
        </p>
        {service.about && <p className="line-clamp-2 text-sm text-muted-foreground" dir="auto">{service.about}</p>}
      </div>
      <Button
        type="button"
        size="sm"
        variant={added ? 'secondary' : 'default'}
        className="shrink-0 rounded-full"
        aria-pressed={added}
        aria-label={added ? tf('Remove {name} from Home', { name: service.name }) : tf('Add {name} to Home', { name: service.name })}
        disabled={!added && full}
        onClick={onToggle}
      >
        {added ? <Check /> : <Plus />}
        {added ? t('Added') : t('Add')}
      </Button>
    </li>
  );
}

/** Pick custom feeds for Home: feed services that answered requests in the last week. */
export function FeedsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { user } = useCurrentUser();
  const { settings, updateSettings } = useChatSettings();
  const services = useFeedServices(open);
  const saved = settings.savedFeeds;
  const full = saved.length >= MAX_SAVED_FEEDS;
  // A personalized feed needs to know who is asking.
  const list = (services.data ?? []).filter((service) => user || !service.personalized);

  const toggle = (service: FeedService) => {
    const added = saved.some((feed) => feed.a === service.address);
    updateSettings({
      savedFeeds: added
        ? saved.filter((feed) => feed.a !== service.address)
        : [...saved, { a: service.address, name: service.name, ...(service.personalized ? { personal: true, ...(service.encrypted ? { encrypted: true } : {}) } : {}) }],
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Feeds')}</DialogTitle>
          <DialogDescription>{t('Feeds from services on Nostr')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {full && <p className="pb-2 text-sm text-muted-foreground">{tf('Up to {n} feeds on Home', { n: MAX_SAVED_FEEDS })}</p>}
          {services.isLoading ? (
            <ul aria-busy="true" aria-label={t('Loading feeds')} className="divide-y">
              {Array.from({ length: 5 }, (_, index) => (
                <li key={index} className="flex items-center gap-3 py-3">
                  <Skeleton className="size-11 shrink-0 rounded-xl" />
                  <div className="flex-1 space-y-1.5">
                    <Skeleton className="h-4 w-36" />
                    <Skeleton className="h-3 w-full" />
                  </div>
                  <Skeleton className="h-8 w-16 rounded-full" />
                </li>
              ))}
            </ul>
          ) : services.isError ? (
            <div className="rounded-2xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
              <p>{t('Could not load feeds.')}</p>
              <Button type="button" variant="outline" className="mt-4 rounded-full" onClick={() => void services.refetch()}>{t('Try again')}</Button>
            </div>
          ) : list.length === 0 ? (
            <p className="rounded-2xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">{t('No feeds found right now.')}</p>
          ) : (
            <ul aria-label={t('Feeds')} className="divide-y">
              {list.map((service) => (
                <FeedRow
                  key={service.address}
                  service={service}
                  added={saved.some((feed) => feed.a === service.address)}
                  full={full}
                  onToggle={() => toggle(service)}
                />
              ))}
            </ul>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
