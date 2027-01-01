import { Play } from 'lucide-react';
import { Suspense, useState } from 'react';

import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { canOpenApps, type Webxdc } from '@/lib/social/webxdc';
import { lazy } from '@/lib/lazy';

const WebxdcHost = lazy(() => import('@/components/miniapps/WebxdcHost'));

/** Opens a small app shared as a file. */
export function WebxdcButton({ app, className }: { app: Webxdc; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!canOpenApps) return null;
  return (
    <div className={className}>
      <Button type="button" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => setOpen(true)}><Play /> {t('Open')}</Button>
      {open && <Suspense fallback={null}><WebxdcHost app={app} onClose={() => setOpen(false)} /></Suspense>}
    </div>
  );
}
