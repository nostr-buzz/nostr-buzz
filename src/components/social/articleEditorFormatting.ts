export type Format = 'h1' | 'h2' | 'h3' | 'bold' | 'italic' | 'strike' | 'bullet' | 'number' | 'quote' | 'code' | 'fence' | 'table' | 'rule';

export interface TextEdit {
  from: number;
  to: number;
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

export function replaceSelection(from: number, to: number, text: string, selectFrom = text.length, selectTo = selectFrom): TextEdit {
  return { from, to, text, selectionStart: from + selectFrom, selectionEnd: from + selectTo };
}

function lineEdit(value: string, start: number, end: number, kind: 'h1' | 'h2' | 'h3' | 'bullet' | 'number' | 'quote'): TextEdit {
  const from = value.slice(0, start).lastIndexOf('\n') + 1;
  // A selection ending at the start of the next line doesn't include that line.
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const newline = value.indexOf('\n', last);
  const to = newline < 0 ? value.length : newline;
  const lines = value.slice(from, to).split('\n');
  const heading = { h1: '# ', h2: '## ', h3: '### ' } as const;
  const prefix = (index: number) => {
    if (kind === 'number') return `${index + 1}. `;
    if (kind === 'bullet') return '- ';
    if (kind === 'quote') return '> ';
    return heading[kind];
  };
  const marker = kind === 'quote' ? /^> ?/ : kind === 'number' || kind === 'bullet' ? /^(?:[-*+]|\d+[.)]) +/ : /^#{1,6} +/;
  const parts = lines.map(line => {
    const indent = line.match(/^[ \t]*/)?.[0] ?? '';
    const old = line.slice(indent.length).match(marker)?.[0] ?? '';
    return { line, indent, old };
  });
  const remove = parts.every(({ old }) => {
    if (kind === 'number') return /^\d/.test(old);
    if (kind === 'bullet') return /^[-*+]/.test(old);
    if (kind === 'quote') return old.startsWith('>');
    return old.trimEnd() === heading[kind].trimEnd();
  });
  let lineStart = from;
  let delta = 0;
  let selectionStart = start;
  let selectionEnd = end;
  const changed = parts.map(({ line, indent, old }, i) => {
    const next = remove ? '' : prefix(i);
    const markerStart = lineStart + indent.length;
    const shift = (position: number) => position < markerStart
      ? position + delta
      : markerStart + delta + next.length + Math.max(0, position - markerStart - old.length);
    if (lineStart <= start && start <= lineStart + line.length) selectionStart = shift(start);
    if (lineStart <= end && end <= lineStart + line.length) selectionEnd = shift(end);
    lineStart += line.length + 1;
    delta += next.length - old.length;
    return indent + next + line.slice(indent.length + old.length);
  });
  if (end > to) selectionEnd = end + delta;
  return { from, to, text: changed.join('\n'), selectionStart, selectionEnd };
}

function blockEdit(value: string, from: number, to: number, body: string, selectFrom: number, selectTo: number): TextEdit {
  const before = value.slice(0, from);
  const after = value.slice(to);
  const leading = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
  const trailing = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  return replaceSelection(from, to, leading + body + trailing, leading.length + selectFrom, leading.length + selectTo);
}

export function formatSelection(value: string, start: number, end: number, kind: Format): TextEdit {
  const selected = value.slice(start, end);
  switch (kind) {
    case 'h1': case 'h2': case 'h3': case 'bullet': case 'number': case 'quote':
      return lineEdit(value, start, end, kind);
    case 'table': {
      const table = '| Column 1 | Column 2 |\n| --- | --- |\n| Cell 1 | Cell 2 |';
      return blockEdit(value, end, end, table, 2, 2 + 'Column 1'.length);
    }
    case 'rule': {
      const edit = blockEdit(value, end, end, '---', 3, 3);
      const nextLine = edit.selectionEnd + 2;
      return { ...edit, selectionStart: nextLine, selectionEnd: nextLine };
    }
    case 'fence': {
      const body = selected || 'code';
      const fence = backticks(body, 3);
      return blockEdit(value, start, end, `${fence}\n${body}\n${fence}`, fence.length + 1, fence.length + 1 + body.length);
    }
    default: {
      // Double-click word selection often includes the following space. Emphasis
      // delimiters must touch the word for the preview to render the emphasis.
      if (kind !== 'code' && selected.trim() && selected !== selected.trim()) {
        return formatSelection(value, start + selected.length - selected.trimStart().length,
          end - selected.length + selected.trimEnd().length, kind);
      }
      const body = selected || ({ bold: 'bold text', italic: 'italic text', strike: 'text', code: 'code' } as const)[kind];
      const mark = kind === 'bold' ? '**' : kind === 'italic' ? '*' : kind === 'strike' ? '~~' : backticks(body, 1);
      const pad = kind === 'code' && (body.startsWith('`') || body.endsWith('`')) ? ' ' : '';
      const left = mark + pad;
      const right = pad + mark;
      const before = value.slice(0, start);
      const after = value.slice(end);
      if (selected && before.endsWith(left) && after.startsWith(right)
          && !(kind === 'italic' && before.endsWith('**') && !before.endsWith('***'))) {
        return replaceSelection(start - left.length, end + right.length, selected, 0, selected.length);
      }
      return replaceSelection(start, end, left + body + right, left.length, left.length + body.length);
    }
  }
}

function backticks(value: string, minimum: number): string {
  let length = minimum;
  for (const match of value.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
  return '`'.repeat(length);
}

/** The caller validates the HTTPS URL. Keep bracket and destination syntax literal. */
export function resourceMarkdown(kind: 'image' | 'link', label: string, url: string): string {
  const text = (label.trim() || (kind === 'link' ? url : ''))
    .replace(/\s*\r?\n\s*/g, ' ')
    .replace(/[\\[\]*_`~<>|&]/g, char => `&#${char.charCodeAt(0)};`);
  const literal = url.replaceAll('\\', '\\\\').replaceAll('&', '&amp;');
  const destination = /[()]/.test(literal) ? `<${literal}>` : literal;
  return `${kind === 'image' ? '!' : ''}[${text}](${destination})`;
}
