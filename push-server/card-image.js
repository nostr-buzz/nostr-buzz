import { spawn } from 'node:child_process';

/**
 * The picture of a shared link when it has none of its own: who wrote it and the words, drawn as
 * a 1200 x 630 PNG. Drawn from plain text on this server; nothing in a post is read as markup.
 */

const WIDTH = 1200;
const HEIGHT = 630;
const MARGIN = 72;
/** The Noto fonts of the image (Dockerfile); other scripts and emoji are found by themselves. */
const FONTS = 'Noto Sans, Noto Sans Arabic, Helvetica, Arial, sans-serif';
const CJK = /[\u1100-\u11ff\u2e80-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
/** The first letter decides which side a text starts on, as in the app. */
const RTL = /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u;

const xml = (text) => String(text).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
/** Without characters XML forbids, and without marks that turn the direction of what follows. */
const plain = (text) => String(text ?? '').replace(/[\p{Cc}\p{Cs}\p{Co}\p{Cn}\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim();

/** About how wide text is, in ems. Close enough to break lines with room to spare. */
function ems(text) {
  let width = 0;
  for (const char of text) {
    width += CJK.test(char) ? 1 : /\p{Extended_Pictographic}/u.test(char) ? 1.25 : /[\p{M}\u200d\ufe0f]/u.test(char) ? 0 : /[\p{Lu}mwMW@%&]/u.test(char) ? 0.74 : /[\sil.,:;'|!()[\]]/.test(char) ? 0.32 : 0.58;
  }
  return width;
}

/** Breaks text into at most `max` lines of `width` ems. The last one says when there was more. */
export function wrap(text, width, max) {
  const lines = [];
  let current = '';
  // East Asian text has no spaces: it breaks anywhere. So does a word longer than a line.
  const pieces = text.match(/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]|[^\s\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]+|\s+/g) ?? [];
  const queue = [...pieces];
  while (queue.length) {
    const piece = queue.shift();
    if (ems(current + piece.trimEnd()) <= width) {
      current += piece;
      continue;
    }
    if (current.trim()) {
      lines.push(current.trim());
      current = '';
      queue.unshift(piece.trimStart());
    } else {
      const chars = [...piece];
      let fit = 1;
      while (fit < chars.length && ems(chars.slice(0, fit + 1).join('')) <= width) fit++;
      lines.push(chars.slice(0, fit).join(''));
      if (fit < chars.length) queue.unshift(chars.slice(fit).join(''));
    }
    if (lines.length === max) {
      const left = queue.join('').trim();
      if (left) lines[max - 1] = `${lines[max - 1].replace(/[\s.,;:]+$/, '')}…`;
      return lines;
    }
  }
  if (current.trim()) lines.push(current.trim());
  return lines;
}

function line(text, { y, size, weight = 400, color, left = MARGIN, rtl = false }) {
  return `<text x="${rtl ? WIDTH - MARGIN : left}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}" direction="${rtl ? 'rtl' : 'ltr'}">${xml(text)}</text>`;
}

const image = (data, x, y, size, clip) => `<image href="${data}" x="${x}" y="${y}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice"${clip ? ` clip-path="url(#${clip})"` : ''}/>`;

/** `avatar` and `logo` are data: addresses made by the caller. */
export function cardSvg({ name, address, text, title, avatar, logo }) {
  const who = wrap(plain(name) || 'nostr.buzz', 14, 1)[0] ?? '';
  const heading = title ? wrap(plain(title), 17, 2) : [];
  const size = heading.length ? 36 : 44;
  const words = wrap(plain(text), (WIDTH - 2 * MARGIN) / size, heading.length ? 4 - heading.length : 4);
  let y = 290;
  const rows = [];
  for (const row of heading) { rows.push(line(row, { y, size: 60, weight: 700, color: '#fafaf9', rtl: RTL.test(title) })); y += 74; }
  for (const row of words) { rows.push(line(row, { y, size, color: '#e7e5e4', rtl: RTL.test(text) })); y += size * 1.4; }
  const beside = { left: MARGIN + 156 };
  const initial = xml([...who][0]?.toUpperCase() ?? '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" font-family="${FONTS}">
<defs><clipPath id="round"><circle cx="${MARGIN + 62}" cy="${MARGIN + 62}" r="62"/></clipPath><clipPath id="corners"><rect x="${MARGIN}" y="${HEIGHT - 96}" width="48" height="48" rx="11"/></clipPath></defs>
<rect width="${WIDTH}" height="${HEIGHT}" fill="#1c1917"/><rect width="${WIDTH}" height="10" fill="#fbbf24"/>
${avatar ? image(avatar, MARGIN, MARGIN, 124, 'round') : `<circle cx="${MARGIN + 62}" cy="${MARGIN + 62}" r="62" fill="#fbbf24"/><text x="${MARGIN + 62}" y="${MARGIN + 84}" font-size="62" font-weight="700" fill="#1c1917" text-anchor="middle">${initial}</text>`}
${line(who, { y: address ? 126 : 150, size: 52, weight: 700, color: '#fafaf9', ...beside })}
${address ? line(wrap(plain(address), 30, 1)[0] ?? '', { y: 174, size: 30, color: '#a8a29e', ...beside }) : ''}
${rows.join('\n')}
${logo ? image(logo, MARGIN, HEIGHT - 96, 48, 'corners') : ''}<text x="${logo ? MARGIN + 62 : MARGIN}" y="${HEIGHT - 61}" font-size="30" font-weight="700" fill="#fbbf24">nostr.buzz</text>
</svg>`;
}

/** Drawn by a program of its own (librsvg), so it never holds up messages. */
export function drawCard(card) {
  return new Promise((resolve, reject) => {
    const program = spawn('rsvg-convert', ['--format', 'png'], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 8000 });
    const parts = [];
    program.stdout.on('data', (part) => parts.push(part));
    program.stdin.on('error', () => { /* It ended early: 'close' says so. */ });
    program.on('error', reject);
    program.on('close', (code) => (code === 0 && parts.length ? resolve(Buffer.concat(parts)) : reject(new Error('The card was not drawn'))));
    program.stdin.end(cardSvg(card));
  });
}
