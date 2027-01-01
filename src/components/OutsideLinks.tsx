import { Suspense, useEffect, useState } from 'react';

import { inAppWindow, openOutside, outsideUrl } from '@/lib/outsideLink';
import { lazy } from '@/lib/lazy';

const OutsideLinkDialog = lazy(() => import('@/components/OutsideLinkDialog'));

/** Asks before a link to another site opens in the browser. */
export function OutsideLinks() {
  const [url, setUrl] = useState<string>();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      const to = link && outsideUrl(link);
      if (!to || (to.ours && !inAppWindow())) return;
      // Heard on the link itself, so a click that was swallowed on the way (the end of a swipe) asks nothing.
      const ask = (click: Event) => {
        if (click.defaultPrevented) return;
        click.preventDefault();
        if (to.ours) return openOutside(to.url);
        setUrl(to.url);
        setOpen(true);
      };
      link.addEventListener('click', ask, { once: true });
      window.setTimeout(() => link.removeEventListener('click', ask));
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, []);

  if (!url) return null;
  return <Suspense><OutsideLinkDialog url={url} open={open} onOpenChange={setOpen} /></Suspense>;
}
