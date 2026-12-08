import { t } from '@/lib/i18n';

/** The id of the post composer at the top of the home timeline. */
export const HOME_COMPOSER_ID = 'home-post-composer';

/**
 * Scrolls to the home composer and puts the cursor in it. Returns false when the page has no
 * home composer, so the caller can open the compose dialog instead. Home stays mounted but
 * hidden while another tab shows; its composer only counts when it is on screen.
 */
export function focusHomeComposer(): boolean {
  const composer = document.getElementById(HOME_COMPOSER_ID);
  if (!composer?.getClientRects().length) return false;
  composer.scrollIntoView({ block: 'start' });
  const editor = composer.querySelector('textarea');
  if (editor?.hidden) {
    // The composer's edit action restores the textarea and its focus.
    composer.querySelector<HTMLButtonElement>(`button[aria-label="${t('Edit text')}"]:enabled`)?.click();
  } else {
    (editor && !editor.disabled ? editor : composer).focus({ preventScroll: true });
  }
  return true;
}
