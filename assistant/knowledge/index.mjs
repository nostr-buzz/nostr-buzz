// A small, read-only index shared by the API and the offline refresh command.
import { DatabaseSync } from 'node:sqlite';

export const knowledgePath = () => process.env.ASSISTANT_KB_DB || '/state/knowledge.sqlite';

const stop = new Set('a an the of and what is how do does to i for my are can you in me about it be on or with'.split(' '));
const aliases = [
  [/خصوصی|خاص|محرمانه|سری|private key|account recovery|protect my key|backup|بازیابی|استرداد/iu, 'private key backup nsec signing'],
  [/رله|رحيل|خادم|relay/iu, 'relay websocket'],
  [/زپ|ساتوشی|لايتنينغ|zap|لایتنینگ|إكرامي|البرق/iu, 'zap lightning'],
  [/نستر|نوستر|نوستِر/iu, 'nostr'],
  [/حساب|ثبت.?نام|sign.?up|onboard|create (?:a |an )?(?:nostr )?account/iu, 'signup account onboarding'],
  [/رمزنگاری|تشفير|التشفير/iu, 'encryption'],
  [/پرداخت|الدفع|کیف پول|محفظة/iu, 'wallet lightning payments'],
  [/امضا|توقيع/iu, 'signature signer'],
  [/پیام|رسائل/iu, 'private messages'],
  [/سانسور|رقابة|ناشناس|مجهول الهوية|خصوصیت|الخصوصية|censor|anonymity/iu, 'privacy censorship limitations relay policy'],
  [/nostr\.buzz|نوستر[ .]باز|نستر[ .]باز/iu, 'nostrbuzz product'],
];
const normalize = value => value.toLowerCase().normalize('NFKC')
  .replace(/[۰-۹]/gu, c => String(c.charCodeAt(0) - 1776))
  .replace(/[٠-٩]/gu, c => String(c.charCodeAt(0) - 1632));
const nipNumbers = text => [...new Set(Array.from(text.matchAll(/(?:\bnip|نیپ|نيب|نیب)[\s‐‑–-]*(\d{1,3})\b/giu), m => m[1].padStart(2, '0')))];

export function search(db, input, { limit = 4 } = {}) {
  const text = normalize(String(input).slice(0, 2000));
  const numbers = nipNumbers(text);
  const tokens = [...new Set((text + ' ' + aliases.filter(([p]) => p.test(text)).map(([, s]) => s).join(' '))
    .match(/[\p{L}\p{N}]+/gu) || [])].filter(s => s.length > 1 && !stop.has(s)).slice(0, 36);
  const max = Math.min(8, Math.max(1, Math.trunc(limit) || 4));
  // Unknown identifiers must not borrow the definition of a different NIP.
  const ids = numbers.map(n => 'nip-' + n);
  const found = [];
  const add = row => {
    if (row && found.length < max && !found.some(item => item.id === row.id)) found.push(row);
  };
  const fields = 'd.id, d.title, d.url, d.version, d.updatedAt, c.body AS text';
  const join = ' FROM chunks c JOIN documents d ON d.id=c.document ';
  const intro = db.prepare('SELECT ' + fields + join + 'WHERE d.id=? ORDER BY c.rowid LIMIT 1');
  // Prefer the account guide for backup instructions. A wallet seed and a Nostr
  // account key have different recovery procedures.
  if (!numbers.length && /private key|secret key|nsec|کلید خصوصی|مفتاح.{0,12}خاص/iu.test(text)
    && /back[ -]?up|recover|lost|پشتیبان|بازیابی|گم شد|احتياطي|استعاد|فقد/iu.test(text)
    && !/wallet|bitcoin|کیف پول|بیت.?کوین|محفظة|بيتكوين/iu.test(text)) {
    const guide = intro.get('buzz-key-backup');
    if (guide) return [guide];
  }
  for (const number of numbers) {
    add(intro.get('nip-' + number) ?? db.prepare('SELECT ' + fields + join +
      "WHERE d.id='nips-index' AND instr(c.body, ?) > 0 ORDER BY c.rowid LIMIT 1").get('NIP-' + number + ':'));
  }
  if (/^(what (is|are)|how does|introduce|define)?\s*nostr\s*(work)?[?.! ]*$/u.test(text) || /^(نستر|نوستر) (چیست|چیه)/u.test(text)) {
    add(intro.get('nip-01'));
    add(intro.get('protocol'));
    add(intro.get('site-nostr.com'));
  }
  if (!numbers.length && /\bwhat (?:is|are|does) (?:an? |the )?(?:nostr )?relays?\b|رله.{0,25}(?:چیست|چیه|چه کاری|چه کار)|ما (?:هو|هي) (?:خادم الترحيل|المرحلات|المرحل)/iu.test(text)) {
    add(intro.get('nip-01'));
  }
  if (!numbers.length && /\bwhat (?:is|are) (?:a )?zaps?\b|زپ (?:یعنی|چیست|چیه)|(?:إيصال|طلب) (?:ال)?زاب/iu.test(text)) {
    add(intro.get('nip-57'));
  }
  if (tokens.length) {
    // Each token is constructed from letters/numbers only. No visitor-controlled FTS operators.
    const rows = db.prepare('SELECT ' + fields + join + ' WHERE chunks MATCH ? ORDER BY bm25(chunks,0,4,1) LIMIT 64')
      .all(tokens.map(s => '"' + s + '"').join(' OR '));
    for (const row of rows) {
      if (ids.length && !ids.includes(row.id)) continue;
      // For explicitly named NIPs include the best matching passage along with their status.
      const summary = found.find(item => item.id === row.id);
      if (summary && ids.includes(row.id) && !summary.text.includes(row.text) && summary.text.length < 2200) {
        summary.text = (summary.text + '\n' + row.text).slice(0, 3200);
      } else add(row);
    }
  }
  return found;
}

let reader;
export function retrieve(query, options) {
  reader ??= new DatabaseSync(knowledgePath(), { readOnly: true });
  return search(reader, query, options);
}
