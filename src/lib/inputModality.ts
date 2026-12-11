/**
 * Focus borders and rings show only for someone moving around with the keyboard. Browsers ring a
 * control that code focuses (a dialog opening on its first field, a menu or dialog giving focus back
 * to its button, a select just picked from) and the ring stayed until the next click. The root gets
 * `data-input="keyboard"` at a Tab and `"pointer"` at a click or a tap, and index.css draws focus
 * styles under "keyboard" only. Other keys change nothing: Escape closing a menu, Enter in a dialog or
 * typing in a field are not moving around the page, and until a Tab there are no rings at all.
 */
export function watchInputModality(root = document.documentElement) {
  const set = (value: 'pointer' | 'keyboard') => {
    if (root.dataset.input !== value) root.dataset.input = value;
  };
  const pointer = () => set('pointer');
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey) set('keyboard');
  };
  window.addEventListener('pointerdown', pointer, { capture: true, passive: true });
  window.addEventListener('keydown', key, { capture: true });
  return () => {
    window.removeEventListener('pointerdown', pointer, { capture: true });
    window.removeEventListener('keydown', key, { capture: true });
  };
}
