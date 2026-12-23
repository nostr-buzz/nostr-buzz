import { attachScrollbars } from '@/lib/scrollbars';
import { history, historyKeymap, insertNewline, standardKeymap } from '@codemirror/commands';
import { Compartment, EditorSelection, EditorState, Facet, type Range, StateField } from '@codemirror/state';
import { type Command, Decoration, type DecorationSet, EditorView, type KeyBinding, keymap, placeholder, WidgetType } from '@codemirror/view';
import { type Ref, type RefObject, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { EmojiImage } from '@/components/CustomEmoji';
import { type CustomEmoji, customEmojiMatches } from '@/lib/customEmoji';
import { unicodeEmojiMatches } from '@/lib/emojiLayout';
import { tokenizeEmojiMessage } from '@/lib/messageParts';

import { t } from '@/lib/i18n';
const widgetRoots = new WeakMap<HTMLElement, Root>();

class DraftEmoji extends WidgetType {
  constructor(readonly emoji: CustomEmoji) { super(); }

  eq(other: DraftEmoji) {
    return this.emoji.shortcode === other.emoji.shortcode && this.emoji.url === other.emoji.url;
  }

  toDOM() {
    const host = document.createElement('span');
    host.contentEditable = 'false';
    host.setAttribute('aria-label', ':' + this.emoji.shortcode + ':');
    const root = createRoot(host);
    widgetRoots.set(host, root);
    root.render(<EmojiImage emoji={this.emoji} composing />);
    return host;
  }

  destroy(host: HTMLElement) {
    const root = widgetRoots.get(host);
    widgetRoots.delete(host);
    // The editor can be removed during a React commit.
    if (root) queueMicrotask(() => root.unmount());
  }
}

type Definitions = ReadonlyMap<string, CustomEmoji>;
const emojiDefinitions = Facet.define<Definitions, Definitions>({ combine: values => values[0] });
const draftHistory = new Compartment();
const nativeMark = Decoration.mark({ class: 'native-emoji' });

// Only the display changes. Copy, selection, drafts and sending use the original text.
function decorate(state: EditorState): DecorationSet {
  const matches: Range<Decoration>[] = [];
  let offset = 0;
  for (const part of tokenizeEmojiMessage(state.doc.toString())) {
    if (part.type === 'text') {
      for (const { start, end, emoji } of customEmojiMatches(part.value, state.facet(emojiDefinitions))) {
        matches.push(Decoration.replace({ widget: new DraftEmoji(emoji) }).range(offset + start, offset + end));
      }
      for (const match of unicodeEmojiMatches(part.value)) {
        matches.push(nativeMark.range(offset + match.index, offset + match.index + match[0].length));
      }
    }
    offset += part.value.length;
  }
  return Decoration.set(matches, true);
}

const emojiDisplay = StateField.define<DecorationSet>({
  create: decorate,
  update: (previous, tr) => tr.docChanged || tr.startState.facet(emojiDefinitions) !== tr.state.facet(emojiDefinitions)
    ? decorate(tr.state) : previous,
  provide: field => [
    EditorView.decorations.from(field),
    EditorView.atomicRanges.of(view => view.state.field(field)),
  ],
});

interface Props {
  ref: Ref<EditorView>;
  value: string;
  definitions: Definitions;
  disabled: boolean;
  hint: string;
  group: boolean;
  listId?: string;
  activeId?: string;
  onChange: (value: string, caret: number) => void;
  onSelect: (value: string, caret: number) => void;
}

function controls({ disabled, hint, group, listId, activeId }: Props) {
  return [
    EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled), placeholder(hint),
    EditorView.contentAttributes.of({
      'aria-label': t('Message'), 'aria-multiline': 'true', 'aria-placeholder': hint,
      'aria-disabled': String(disabled), 'data-keyboard-anchor': '', spellcheck: 'true',
      autocapitalize: 'sentences', autocorrect: 'on', enterkeyhint: 'enter', dir: 'auto',
      ...(group ? { 'aria-autocomplete': 'list' } : {}),
      ...(listId && activeId ? { 'aria-controls': listId, 'aria-activedescendant': activeId } : {}),
    }),
  ];
}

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

const formatKeymap: readonly KeyBinding[] = [
  { key: 'Mod-b', run: toggleWrap('**'), preventDefault: true },
  { key: 'Mod-i', run: toggleWrap('__'), preventDefault: true },
  { key: 'Mod-Shift-x', run: toggleWrap('~~'), preventDefault: true },
  { key: 'Mod-Shift-m', run: toggleWrap('```', '`'), preventDefault: true },
];

function editorState(latest: RefObject<Props>, options: Compartment, palette: Compartment) {
  const p = latest.current;
  return EditorState.create({
    doc: p.value,
    extensions: [
      options.of(controls(p)), palette.of(emojiDefinitions.of(p.definitions)),
      emojiDisplay, EditorView.lineWrapping, EditorView.perLineTextDirection.of(true),
      draftHistory.of(history()), keymap.of([{ key: 'Enter', run: insertNewline, shift: insertNewline }, ...formatKeymap, ...historyKeymap, ...standardKeymap]),
      EditorView.updateListener.of(update => {
        if (update.transactions.some(tr => tr.isUserEvent('reset'))) return;
        const caret = update.state.selection.main.head;
        if (update.docChanged) latest.current.onChange(update.state.doc.toString(), caret);
        else if (update.selectionSet && update.view.hasFocus) latest.current.onSelect(update.state.doc.toString(), caret);
      }),
    ],
  });
}

export function MessageEditor(props: Props) {
  const { ref, value, definitions, disabled, hint, group, listId, activeId } = props;
  const field = useRef<EditorView | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  const options = useRef(new Compartment());
  const palette = useRef(new Compartment());
  useLayoutEffect(() => { latest.current = props; });

  useLayoutEffect(() => {
    const view = new EditorView({ parent: host.current!, state: editorState(latest, options.current, palette.current) });
    const detach = attachScrollbars(view.scrollDOM, view.dom, 'both');
    field.current = view;
    return () => { detach(); field.current = null; view.destroy(); };
  }, []);
  useImperativeHandle(ref, () => field.current!, []);

  useLayoutEffect(() => {
    field.current?.dispatch({ effects: options.current.reconfigure(controls(latest.current)) });
  }, [disabled, hint, group, listId, activeId]);

  useLayoutEffect(() => {
    field.current?.dispatch({ effects: palette.current.reconfigure(emojiDefinitions.of(definitions)) });
  }, [definitions]);

  useLayoutEffect(() => {
    const view = field.current;
    if (view && view.state.doc.toString() !== value) {
      // A document transaction also clears the mobile IME's text and selection.
      // Start fresh undo history so Undo cannot bring back a submitted message.
      const reset = view.state.update({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        selection: { anchor: 0 }, effects: draftHistory.reconfigure([]), userEvent: 'reset',
      });
      view.dispatch([reset, reset.state.update({ effects: draftHistory.reconfigure(history()) })]);
    }
  }, [value]);

  return <div className="message-editor min-w-0 w-full" ref={host} />;
}
