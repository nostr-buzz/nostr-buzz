import { useContext, useLayoutEffect, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';

import { MobileHeaderContext } from '@/contexts/MobileHeaderContext';
import { usePageShown } from '@/lib/pageShown';

/** Keep the active page's header outside the phone's scrolling content. */
export function PageHeader(props: ComponentProps<'header'>) {
  const slot = useContext(MobileHeaderContext);
  const shown = usePageShown();
  const [host] = useState(() => document.createElement('div'));
  // React disconnects layout effects immediately when a kept page is put away.
  useLayoutEffect(() => {
    if (!slot || !shown) return;
    slot.appendChild(host);
    return () => host.remove();
  }, [slot, shown, host]);
  const header = <header {...props} />;
  if (!slot) return header;
  return shown ? createPortal(header, host) : null;
}
