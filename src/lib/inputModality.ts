// Not text entry: pressing keys on these moves around the page, like anywhere else.
const NOT_TEXT = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden']);
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Fn']);

function typingInto(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLTextAreaElement
    || (target instanceof HTMLInputElement && !NOT_TEXT.has(target.type)));
}

/**
 * Browsers ring a control that code focuses as if the keyboard had: a dialog opening on its first
 * field, a menu or dialog giving focus back to its button, a select just picked from. After a click
 * or a tap that ring then stayed until the next click somewhere else. The root says how the last move
 * was made (`data-input="pointer"` or `"keyboard"`), and index.css shows focus rings for the keyboard
 * only. Typing in a text field is not moving around, and neither is a shortcut: only Tab counts there.
 */
export function watchInputModality(root = document.documentElement) {
  const set = (value: 'pointer' | 'keyboard') => {
    if (root.dataset.input !== value) root.dataset.input = value;
  };
  const pointer = () => set('pointer');
  const key = (event: KeyboardEvent) => {
    if (MODIFIERS.has(event.key) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key !== 'Tab' && typingInto(event.target)) return;
    set('keyboard');
  };
  window.addEventListener('pointerdown', pointer, { capture: true, passive: true });
  window.addEventListener('keydown', key, { capture: true });
  return () => {
    window.removeEventListener('pointerdown', pointer, { capture: true });
    window.removeEventListener('keydown', key, { capture: true });
  };
}
