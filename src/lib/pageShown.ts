import { createContext, useContext, useState } from 'react';

/**
 * False while the page is kept mounted but put away (`Kept`). Overlays drawn over the whole
 * window (sheets, dialogs) are outside the page, so hiding the page does not hide them: they
 * read this to go away with it.
 */
export const PageShownContext = createContext(true);

export function usePageShown(): boolean {
  return useContext(PageShownContext);
}

interface OpenProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Open state for a popup drawn at something on its page (menu, popover, tooltip, hover card).
 * Left open while its page is put away, it would sit in the corner of the window: it closes
 * with the page. Its content must also render nothing then, since closing animations never
 * end in a page put away.
 */
export function useOpenWithPage({ open: given, defaultOpen = false, onOpenChange }: OpenProps) {
  const shown = usePageShown();
  const [own, setOwn] = useState(defaultOpen);
  if (own && !shown) setOwn(false);
  return {
    open: shown && (given ?? own),
    onOpenChange: (next: boolean) => {
      setOwn(next);
      onOpenChange?.(next);
    },
  };
}
