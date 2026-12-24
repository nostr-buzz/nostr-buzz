import { EditorSelection } from '@codemirror/state';
import type { Command, EditorView, KeyBinding } from '@codemirror/view';

/**
 * Telegram's formatting keys. With a selection the marker goes around it (spaces at its ends
 * stay outside); without one the pair is typed and the caret waits inside. The same key on
 * text that already has the marker takes it off again. `markers`: the last one fits one line,
 * the first is used when the selection spans several (code blocks).
 */
function toggleWrap(...markers: string[]): Command {
  return (view) => {
    const { state } = view;
    if (state.readOnly) return false;
    const transaction = state.changeByRange((range) => {
      const picked = state.doc.sliceString(range.from, range.to);
      const from = range.from + (picked.length - picked.trimStart().length);
      const to = Math.max(from, range.to - (picked.length - picked.trimEnd().length));
      const inner = state.doc.sliceString(from, to);
      for (const marker of markers) {
        const size = marker.length;
        // The markers are part of the selection.
        if (inner.length > 2 * size && inner.startsWith(marker) && inner.endsWith(marker)) {
          return {
            changes: [{ from, to: from + size }, { from: to - size, to }],
            range: EditorSelection.range(from, to - 2 * size),
          };
        }
        // They sit right outside it (also an empty pair around the caret).
        if (from >= size && state.doc.sliceString(from - size, from) === marker && state.doc.sliceString(to, to + size) === marker) {
          return {
            changes: [{ from: from - size, to: from }, { from: to, to: to + size }],
            range: EditorSelection.range(from - size, to - size),
          };
        }
      }
      const marker = inner.includes('\n') ? markers[0] : markers[markers.length - 1];
      return {
        changes: [{ from, insert: marker }, { from: to, insert: marker }],
        range: EditorSelection.range(from + marker.length, to + marker.length),
      };
    });
    view.dispatch(state.update(transaction, { scrollIntoView: true, userEvent: 'input.format' }));
    return true;
  };
}

export type TextFormat = 'bold' | 'italic' | 'strike' | 'spoiler' | 'code';

const FORMATS: Record<TextFormat, Command> = {
  bold: toggleWrap('**'),
  italic: toggleWrap('__'),
  strike: toggleWrap('~~'),
  spoiler: toggleWrap('||'),
  code: toggleWrap('```', '`'),
};

/** Puts a format on the picked text, or takes it off again (the formatting buttons). */
export function formatPicked(view: EditorView, format: TextFormat) {
  FORMATS[format](view);
}

export const formatKeymap: readonly KeyBinding[] = [
  { key: 'Mod-b', run: FORMATS.bold, preventDefault: true },
  { key: 'Mod-i', run: FORMATS.italic, preventDefault: true },
  { key: 'Mod-Shift-x', run: FORMATS.strike, preventDefault: true },
  { key: 'Mod-Shift-p', run: FORMATS.spoiler, preventDefault: true },
  { key: 'Mod-Shift-m', run: FORMATS.code, preventDefault: true },
];
