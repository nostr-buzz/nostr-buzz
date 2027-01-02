/** Scripts written without spaces between words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/**
 * Persian as it is written: its own letters in place of Arabic ones, and a half space where the model
 * leaves a whole one («می شود» becomes «می‌شود»).
 */
function persian(text: string): string {
  return text
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/(^|[^\p{L}\p{M}\u200c])(ن?می) (?=\p{L})/gu, '$1$2\u200c')
    .replace(/(?<=\p{L}) (ها(?:یی|ی)?)(?![\p{L}\p{M}])/gu, '\u200c$1')
    .replace(/\s+([،؛؟.!:])/g, '$1')
    .replace(/(?<=\p{Script=Arabic})\?/gu, '؟').replace(/(?<=\p{Script=Arabic}),/gu, '،');
}

/** What was heard, as it goes into a text. */
export function spokenText(text: string, language: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return language === 'fa' ? persian(clean) : clean;
}

/** The words with the spaces they need between what stands before and after them. */
export function between(before: string, words: string, after: string): string {
  const last = before.at(-1);
  const first = after[0];
  const open = !last || /[\s([{«“"'\u200c@#/]/.test(last) || (UNSPACED.test(last) && UNSPACED.test(words[0] ?? ''));
  const close = !first || /[\s.,!?;:)\]}»”،؛؟]/.test(first) || UNSPACED.test(first);
  return `${open ? '' : ' '}${words}${close ? '' : ' '}`;
}

/** Where the last words went in, until the text area shows them: more can come before that. */
const underway = new WeakMap<HTMLTextAreaElement, { caret: number; atEnd: boolean }>();

/** Puts the words where the caret is in a text area of React's, and the caret after them. */
export function insertSpoken(field: HTMLTextAreaElement | null, words: string, setText: (change: (text: string) => string) => void): void {
  const before = field ? underway.get(field) : undefined;
  const atEnd = before?.atEnd ?? (!field || field.selectionStart >= field.value.length);
  const from = field?.selectionStart ?? 0;
  const to = field?.selectionEnd ?? 0;
  const mine = { caret: 0, atEnd };
  if (field) underway.set(field, mine);
  setText((text) => {
    const start = atEnd ? text.length : Math.min(before?.caret ?? from, text.length);
    const end = atEnd ? text.length : Math.min(before?.caret ?? to, text.length);
    const insert = between(text.slice(0, start), words, text.slice(end));
    mine.caret = start + insert.length;
    return text.slice(0, start) + insert + text.slice(end);
  });
  requestAnimationFrame(() => {
    if (!field || underway.get(field) !== mine) return;
    underway.delete(field);
    field.setSelectionRange(mine.caret, mine.caret);
    if (atEnd) field.scrollTop = field.scrollHeight;
  });
}
