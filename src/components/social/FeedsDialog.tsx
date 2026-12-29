import { Check, Plus, Rss } from 'lucide-react';
import { useState } from 'react';

import { BlobImage } from '@/components/media/BlobMedia';
import { FeedEditor } from '@/components/social/FeedEditor';
import { OrderList } from '@/components/social/OrderList';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFeedServices } from '@/hooks/useDvmFeeds';
import { t, tf } from '@/lib/i18n';
import { type FeedService, MAX_SAVED_FEEDS } from '@/lib/social/dvmFeeds';
import { EMPTY_FEED, feedForm, feedJson, HIDEABLE, MAX_OWN_FEEDS, type OwnFeed, partLabel, readFeedFilter, readHidden } from '@/lib/social/feedFilter';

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

const heading = 'text-sm font-semibold text-muted-foreground';

/** Feeds the person put together, and a way to make one more. */
function OwnFeeds({ onEdit }: { onEdit: (feed: OwnFeed | 'new') => void }) {
  const { settings: { ownFeeds }, updateSettings } = useChatSettings();
  return (
    <section aria-labelledby="own-feeds" className="space-y-3">
      <h3 id="own-feeds" className={heading}>{t('Your feeds')}</h3>
      {ownFeeds.length > 0 && (
        <OrderList items={ownFeeds.map((feed) => ({ ...feed, key: feed.id }))} label={t('Your feeds')}
          render={({ name }) => <span dir="auto" className="min-w-0 flex-1 truncate font-medium">{name}</span>}
          onOrder={(items) => updateSettings({ ownFeeds: items.map(({ id, name, filter }) => ({ id, name, filter })) })}
          onEdit={({ id, name, filter }) => onEdit({ id, name, filter })}
          onRemove={({ id }) => updateSettings({ ownFeeds: ownFeeds.filter((feed) => feed.id !== id) })} />
      )}
      <Button type="button" className="w-full rounded-full" disabled={ownFeeds.length >= MAX_OWN_FEEDS} onClick={() => onEdit('new')}><Plus /> {t('New feed')}</Button>
    </section>
  );
}

/** What Following, Topics and Global show besides plain posts. */
function HomeParts() {
  const { settings: { hiddenPosts }, updateSettings } = useChatSettings();
  const hidden = readHidden(hiddenPosts);
  return (
    <section aria-labelledby="home-parts" className="space-y-3">
      <h3 id="home-parts" className={heading}>{t('Show on Home')}</h3>
      <div className="grid rounded-2xl border px-4 sm:grid-cols-2 sm:gap-x-8">
        {HIDEABLE.map((part) => (
          <label key={part} className="flex min-h-12 items-center justify-between gap-4 font-medium">
            {partLabel(part)}
            <Switch checked={!hidden.includes(part)} onCheckedChange={(shown) => updateSettings({ hiddenPosts: (shown ? hidden.filter((other) => other !== part) : [...hidden, part]).join(',') })} />
          </label>
        ))}
      </div>
    </section>
  );
}

/** Pick custom feeds for Home: feed services that answered requests in the last week. */
export function FeedsDialog({ open, onOpenChange, onMade }: { open: boolean; onOpenChange: (open: boolean) => void; onMade?: (feed: OwnFeed) => void }) {
  const { user } = useCurrentUser();
  const { settings, updateSettings } = useChatSettings();
  const services = useFeedServices(open);
  const [editing, setEditing] = useState<OwnFeed | 'new'>();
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
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Feeds')}</DialogTitle>
          <DialogDescription>{t('Choose what Home shows.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-6">
          <OwnFeeds onEdit={setEditing} />
          <HomeParts />
          <section aria-labelledby="service-feeds">
          <h3 id="service-feeds" className={heading}>{t('Feeds from services on Nostr')}</h3>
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
          </section>
        </DialogBody>
      </DialogContent>
    </Dialog>
    {editing && (
      <FeedEditor
        title={editing === 'new' ? t('New feed') : t('Edit feed')}
        name={editing === 'new' ? '' : editing.name}
        form={(editing !== 'new' && feedForm(readFeedFilter(editing.filter) ?? {})) || { ...EMPTY_FEED, from: user ? 'follows' : 'everyone' }}
        taken={settings.ownFeeds.map(({ name }) => name)}
        onSave={async (name, form) => {
          const feed: OwnFeed = { id: editing === 'new' ? `own-${Date.now().toString(36)}` : editing.id, name, filter: feedJson(form) };
          updateSettings({ ownFeeds: editing === 'new' ? [...settings.ownFeeds, feed] : settings.ownFeeds.map((other) => other.id === feed.id ? feed : other) });
          if (editing === 'new') onMade?.(feed);
        }}
        onClose={() => setEditing(undefined)}
      />
    )}
    </>
  );
}
