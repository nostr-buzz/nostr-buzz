/** Splits code into coloured pieces: comments, words in quotes, numbers and the common keywords. */
export type CodePiece = { text: string; kind?: 'comment' | 'string' | 'number' | 'keyword' | 'added' | 'removed' | 'place' };

const KEYWORDS = new Set(('abstract and as assert async await begin bool boolean break case catch char class const continue def default defer del delete do double elif else end enum except export extends '
  + 'extern false False final finally float fn for foreach from func function go goto if impl implements import in include instanceof int interface is lambda let local long loop match mod module mut namespace '
  + 'new nil none None not null nullptr or package pass private protected pub public raise readonly ref return self static struct super switch then this throw throws trait true True try type typedef typeof '
  + 'undefined union unless unsafe until use using val var virtual void when where while with yield SELECT FROM WHERE INSERT INTO UPDATE DELETE CREATE TABLE JOIN ON GROUP ORDER BY LIMIT VALUES SET').split(' '));

const HASH = /^(?:py|python|rb|ruby|sh|bash|zsh|shell|yaml|yml|toml|r|perl|pl|nix|make|makefile|dockerfile|elixir|ex|jq|fish|conf|ini)$/;
const DASH = /^(?:sql|lua|haskell|hs|elm|ada)$/;
/** Longer text stays plain: colouring it would hold the page up. */
const MAX = 40_000;

export function highlightCode(text: string, language = ''): CodePiece[] {
  if (text.length > MAX) return [{ text }];
  const lang = language.toLowerCase();
  if (lang === 'diff' || lang === 'patch') {
    return text.split(/(?<=\n)/).map((line) => ({
      text: line,
      kind: /^(?:\+\+\+|---|diff |index )/.test(line) ? 'keyword' as const : line.startsWith('@@') ? 'place' as const : line[0] === '+' ? 'added' as const : line[0] === '-' ? 'removed' as const : undefined,
    }));
  }
  const comment = HASH.test(lang) ? '#[^\\n]*' : DASH.test(lang) ? '--[^\\n]*' : /^(?:html|xml|svg|md|markdown)$/.test(lang) ? '<!--[\\s\\S]*?-->' : '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/';
  const pattern = new RegExp(`(${comment})|("(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`)|(\\b\\d[\\w.]*\\b)|([A-Za-z_]\\w*)`, 'g');
  const pieces: CodePiece[] = [];
  let at = 0;
  for (const match of text.matchAll(pattern)) {
    const kind = match[1] ? 'comment' : match[2] ? 'string' : match[3] ? 'number' : KEYWORDS.has(match[4]) ? 'keyword' : undefined;
    if (!kind) continue;
    if (match.index > at) pieces.push({ text: text.slice(at, match.index) });
    pieces.push({ text: match[0], kind });
    at = match.index + match[0].length;
  }
  if (at < text.length) pieces.push({ text: text.slice(at) });
  return pieces;
}
