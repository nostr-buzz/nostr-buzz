import { createContext, useContext } from 'react';

/**
 * False while the page is kept mounted but put away (`Kept`). Overlays drawn over the whole
 * window (sheets, dialogs) are outside the page, so hiding the page does not hide them: they
 * read this to go away with it.
 */
export const PageShownContext = createContext(true);

export function usePageShown(): boolean {
  return useContext(PageShownContext);
}
