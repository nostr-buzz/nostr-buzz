import { Puzzle } from 'lucide-react';
import { Suspense, useState } from 'react';

import { MiniAppIcon } from '@/components/miniapps/MiniAppIcon';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { appHost, type MiniApp } from '@/lib/miniapps';
import { lazy } from '@/lib/lazy';

const MiniAppHost = lazy(() => import('@/components/miniapps/MiniAppHost'));

/** A mini app sent to a chat: its name, whose page it is, and a button to open it. */
export function MiniAppCard({ app }: { app: MiniApp }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid w-64 max-w-full gap-2 py-1">
      <div className="flex items-center gap-2 text-xs font-semibold">
        <Puzzle className="size-4" aria-hidden="true" /> {t('Mini app')}
      </div>
      <div className="flex items-center gap-3">
        <MiniAppIcon icon={app.icon} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" dir="auto">{app.title}</p>
          <p className="truncate text-xs opacity-80" dir="ltr">{appHost(app.url)}</p>
        </div>
      </div>
      <Button size="sm" className="rounded-full" onClick={() => setOpen(true)}>{t('Open')}</Button>
      {open && (
        <Suspense fallback={null}>
          <MiniAppHost app={app} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
