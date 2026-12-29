import { useSyncExternalStore } from 'react';

/** Radix marks <body> while a dialog, sheet or modal menu holds the page. */
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { attributes: true, attributeFilter: ['data-scroll-locked'] });
  return () => observer.disconnect();
}

export const useModalOpen = (): boolean => useSyncExternalStore(subscribe, () => document.body.hasAttribute('data-scroll-locked'), () => false);
