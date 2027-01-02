import { type MovedChat, type MovedMessage, typeOf, writers } from '@/lib/move/types';

/**
 * Reads the text file of WhatsApp's "Export chat". Its lines follow the phone's language and region:
 *   Android  31/12/2020, 21:41 - Ali: Hello
 *   iPhone   [31.12.20, 21:41:05] Ali: Hello
 * in any order of day and month, with 12 or 24 hours and with Persian or Arabic digits.
 */

const MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const LINE = /^(\[)?(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})\.?\s*[,،]?\s+(?:([^\d\s[\]-][^\d[\]-]{0,14}?)\s*)?(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\s*([^\d\s[\]-][^\d[\]-]{0,14}?))?\s*(?:\]|\s[-–])\s(.*)$/;
const AFTERNOON = /^(?:p\.?\s?m\.?|م|ب\.?\s?ظ\.?|بعدازظهر|ös|下午|오후|午後|nm\.?|du)$/i;
const MORNING = /^(?:a\.?\s?m\.?|ص|ق\.?\s?ظ\.?|قبل‌ازظهر|öö|上午|오전|午前|vm\.?|de)$/i;
/** The name of a file on a line of its own, then "(file attached)" in the phone's language. */
const ATTACHED_ANDROID = /^(.+\.[a-z0-9]{1,5}) \([^()]+\)$/i;
const ATTACHED_IPHONE = /<[^<>:]+: ([^<>]+\.[a-z0-9]{1,5})>/i;
const EDITED = /\s*<This message was edited>$/;

const latinDigits = (text: string) => text.replace(/[۰-۹٠-٩]/g, (digit) => String(digit.charCodeAt(0) & 15));

interface Raw { date: [number, number, number]; hour: number; minute: number; second: number; from: string; text: string; marked: boolean }

/** A day of the Persian calendar as one of ours: 1399/10/11 is 2020/12/31. */
function fromPersian(year: number, month: number, day: number): [number, number, number] {
  const y = year - 979;
  const days = 365 * y + Math.floor(y / 33) * 8 + Math.floor(((y % 33) + 3) / 4) + (month <= 7 ? (month - 1) * 31 : (month - 1) * 30 + 6) + day - 1;
  const date = new Date(Date.UTC(1600, 2, 20) + (days) * 86_400_000);
  return [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
}

type Order = 'dmy' | 'mdy';

function timeOf({ date: [a, b, c], hour, minute, second }: Raw, order: Order): number {
  let [year, month, day] = String(a).length > 2 ? [a, b, c] : order === 'dmy' ? [c, b, a] : [c, a, b];
  if (year < 100) year += 2000;
  if (year > 1300 && year < 1500) [year, month, day] = fromPersian(year, month, day);
  return Math.floor(new Date(year, month - 1, day, hour, minute, second).getTime() / 1000);
}

/** Whether the day or the month comes first: one of them goes above 12, or else time only runs forward. */
function orderOf(lines: readonly Raw[]): Order {
  if (lines.some(({ date }) => date[0] > 12 && date[0] < 32)) return 'dmy';
  if (lines.some(({ date }) => date[1] > 12)) return 'mdy';
  const back = (order: Order) => {
    let count = 0;
    let before = 0;
    for (const line of lines) {
      const at = timeOf(line, order);
      if (at < before - 86_400) count++;
      before = at;
    }
    return count;
  };
  return back('mdy') < back('dmy') ? 'mdy' : 'dmy';
}

function lines(text: string): Raw[] {
  const found: Raw[] = [];
  /** A notice of the app, such as "Ali joined": what follows it belongs to nobody. */
  let notice = false;
  for (const line of text.split(/\r?\n/)) {
    const plain = line.replace(MARKS, '').replace(/[\u202f\u00a0]/g, ' ');
    const match = LINE.exec(latinDigits(plain.slice(0, 60)) + plain.slice(60));
    if (!match) {
      const last = found.at(-1);
      if (last && !notice) last.text += `\n${plain}`;
      continue;
    }
    // The digits of what was written stay as they were: only its place comes from the match.
    const rest = plain.slice(plain.length - match[10].length);
    const split = rest.indexOf(': ');
    const from = split > 0 ? rest.slice(0, split) : rest.endsWith(':') ? rest.slice(0, -1) : '';
    // Ali created group "Trip: 2020": the colon is inside the quotes. A name can have quotes too, closed ones.
    notice = !from || from.length > 80 || (from.match(/["“”„«»]/g)?.length ?? 0) % 2 > 0;
    if (notice) continue;
    const half = (match[5] ?? match[9])?.trim();
    let hour = Number(match[6]);
    if (half && AFTERNOON.test(half) && hour < 12) hour += 12;
    if (half && MORNING.test(half) && hour === 12) hour = 0;
    found.push({
      date: [Number(match[2]), Number(match[3]), Number(match[4])], hour, minute: Number(match[7]), second: Number(match[8] ?? 0),
      from: from.trim(), text: split > 0 ? rest.slice(split + 2) : '', marked: /: [\u200e\u200f]/.test(line),
    });
  }
  return found;
}

/** `title` is what the file's name says; `has` tells whether a file of that name came along. */
export function readWhatsApp(text: string, title: string, has: (name: string) => boolean): MovedChat | undefined {
  const raw = lines(text);
  if (!raw.length) return undefined;
  const order = orderOf(raw);
  const messages = raw.flatMap((line, index): MovedMessage[] => {
    const at = timeOf(line, order);
    if (!Number.isFinite(at) || at <= 0) return [];
    // The iPhone puts WhatsApp's own notice about encryption in the other person's mouth.
    if (index === 0 && line.marked && line.text.length > 40 && !line.text.includes('<') && !ATTACHED_ANDROID.test(line.text.split('\n')[0])) return [];
    const said = line.text.replace(EDITED, '').trimEnd();
    const [first, ...more] = said.split('\n');
    const android = ATTACHED_ANDROID.exec(first)?.[1];
    const iphone = ATTACHED_IPHONE.exec(said);
    const name = android && has(android) ? android : iphone && has(iphone[1]) ? iphone[1] : undefined;
    if (!name) return said.trim() ? [{ at, from: line.from, text: said, source: said }] : [];
    const caption = (name === android ? more.join('\n') : said.replace(iphone![0], '')).trim();
    const file = { path: name, name, type: typeOf(name) };
    return [{ at, from: line.from, text: '', file, source: said }, ...(caption ? [{ at, from: line.from, text: caption, caption: true, source: said }] : [])];
  });
  if (!messages.length) return undefined;
  const people = writers(messages, (id) => id);
  // A chat of two is named after the other person.
  const other = people.length <= 2 ? people.find(({ name }) => name === title) : undefined;
  return { id: title, app: 'WhatsApp', title, people, messages, me: other && people.find((person) => person !== other)?.id };
}

/** "WhatsApp Chat with Ali.txt", "WhatsApp Chat - Ali.zip", in whatever language: the name at its end. */
export function whatsAppTitle(fileName: string): string | undefined {
  const name = fileName.replace(MARKS, '').replace(/\.(?:txt|zip)$/i, '').replace(/\s*\(\d+\)$/, '').trim();
  if (!/whatsapp|واتساپ|واتس/i.test(name)) return undefined;
  return (/^WhatsApp Chat with (.+)$/i.exec(name) ?? /^.*?whatsapp.*? - (.+)$/i.exec(name) ?? /^WhatsApp[- ]Chat (?:mit )?(.+)$/i.exec(name)
    ?? /^(?:Chat de WhatsApp con|Conversación de WhatsApp con) (.+)$/i.exec(name) ?? /^(.+?) ile WhatsApp Sohbeti$/i.exec(name)
    ?? /(?:مع|با) (.+)$/.exec(name))?.[1]?.trim();
}
