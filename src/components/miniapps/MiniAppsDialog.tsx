import { Globe, Puzzle, Search } from 'lucide-react';
import { Suspense, useMemo, useState } from 'react';

import { MiniAppIcon } from '@/components/miniapps/MiniAppIcon';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useMiniApps } from '@/hooks/useMiniApps';
import { t } from '@/lib/i18n';
import { appHost, miniApp, type MiniApp, recentApps } from '@/lib/miniapps';
import { lazy } from '@/lib/lazy';

const MiniAppHost = lazy(() => import('@/components/miniapps/MiniAppHost'));

function Row({ app, onOpen }: { app: MiniApp; onOpen: (app: MiniApp) => void }) {
  return (
    <li>
      <button type="button" onClick={() => onOpen(app)}
        className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-1.5 text-start outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
        <MiniAppIcon icon={app.icon} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium" dir="auto">{app.title}</span>
          <span className="block truncate text-xs text-muted-foreground" dir="ltr">{appHost(app.url)}</span>
        </span>
      </button>
    </li>
  );
}

/** Pick a mini app to open in this chat: recent ones, ones published on Nostr, or any link. */
export default function MiniAppsDialog({ onClose, onShare, onInsert }: {
  onClose: () => void;
  onShare: (app: MiniApp) => Promise<void>;
  onInsert: (text: string) => void;
}) {
  const [open, setOpen] = useState<MiniApp>();
  const [query, setQuery] = useState('');
  const apps = useMiniApps();
  const [recent] = useState(recentApps);

  const needle = query.trim().toLowerCase();
  // A pasted address opens as a mini app of its own.
  const typed = useMemo(() => {
    const text = query.trim();
    return /^https:\/\/\S+\.\S+/i.test(text) ? miniApp(text, undefined) : undefined;
  }, [query]);
  const match = (app: MiniApp) => !needle || app.title.toLowerCase().includes(needle) || appHost(app.url).includes(needle);
  const recentShown = recent.filter(match);
  const found = (apps.data ?? []).filter((app) => match(app) && !recentShown.some((other) => other.url === app.url));

  if (open) {
    return (
      <Suspense fallback={null}>
        <MiniAppHost app={open} onClose={onClose} onShare={() => onShare(open)} onInsert={open.tool ? onInsert : undefined} />
      </Suspense>
    );
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Puzzle className="size-5 text-amber-500" aria-hidden="true" /> {t('Mini apps')}</DialogTitle>
          <DialogDescription>{t('Small apps that open in the chat.')}</DialogDescription>
        </DialogHeader>
        <div className="relative shrink-0">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} className="ps-9" inputMode="url" autoCapitalize="none" autoCorrect="off"
            placeholder={t('Search or paste a link')} aria-label={t('Search or paste a link')} />
        </div>
        <DialogBody className="min-h-48 space-y-4">
          {typed && (
            <ul>
              <li>
                <button type="button" onClick={() => setOpen(typed)}
                  className="flex min-h-14 w-full items-center gap-3 rounded-xl border px-2 py-1.5 text-start outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted"><Globe className="size-5" aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{t('Open this link')}</span>
                    <span className="block truncate text-xs text-muted-foreground" dir="ltr">{appHost(typed.url)}</span>
                  </span>
                </button>
              </li>
            </ul>
          )}
          {recentShown.length > 0 && (
            <section aria-label={t('Recent')}>
              <h3 className="mb-1 px-2 text-xs font-semibold text-muted-foreground">{t('Recent')}</h3>
              <ul>{recentShown.map((app) => <Row key={app.url} app={app} onOpen={setOpen} />)}</ul>
            </section>
          )}
          {apps.isLoading ? (
            <div className="space-y-2" aria-hidden="true">
              {Array.from({ length: 5 }, (_, index) => (
                <div key={index} className="flex items-center gap-3 px-2 py-1.5">
                  <Skeleton className="size-10 rounded-xl" />
                  <div className="flex-1 space-y-1.5"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-24" /></div>
                </div>
              ))}
            </div>
          ) : found.length > 0 ? (
            <section aria-label={t('From Nostr')}>
              <h3 className="mb-1 px-2 text-xs font-semibold text-muted-foreground">{t('From Nostr')}</h3>
              <ul>{found.map((app) => <Row key={app.url} app={app} onOpen={setOpen} />)}</ul>
            </section>
          ) : !typed && recentShown.length === 0 && (
            <Card className="border-dashed">
              <CardContent className="px-8 py-10 text-center">
                <p className="mx-auto max-w-sm text-muted-foreground">{needle ? t('No mini apps found.') : t('No mini apps yet. Paste a link to open one.')}</p>
              </CardContent>
            </Card>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
