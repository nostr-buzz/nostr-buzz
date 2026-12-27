/**
 * The app's language.
 *
 * English is written in the code; `t('Some text')` looks the same text up in the chosen
 * language and falls back to the English when there is no translation yet. So a missing
 * translation is never a blank or a key, only a line still in English.
 *
 * The language is read once, when the app starts, and changing it reloads the app. That keeps
 * `t` an ordinary function: it works in constants and outside components, with no hook.
 */
export type Language = 'en' | 'fa' | 'ar' | 'de' | 'es' | 'tr';

export const LANGUAGES: { id: Language; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'fa', name: 'فارسی' },
  { id: 'ar', name: 'العربية' },
  { id: 'de', name: 'Deutsch' },
  { id: 'es', name: 'Español' },
  { id: 'tr', name: 'Türkçe' },
];

const STORAGE_KEY = 'nostr-buzz:language';
const RTL: ReadonlySet<Language> = new Set<Language>(['fa', 'ar']);

function stored(): Language {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return LANGUAGES.find(({ id }) => id === value)?.id ?? 'en';
  } catch {
    return 'en';
  }
}

const current: Language = typeof localStorage === 'undefined' ? 'en' : stored();

/**
 * Only the chosen language is downloaded. English needs nothing. For another language the
 * app waits here (a top-level await) until its words arrive, so every `t` call, even one in
 * a constant, already has them. If they cannot be loaded the app starts in English.
 */
async function load(): Promise<Record<string, string> | undefined> {
  try {
    if (current === 'fa') return (await import('./i18n.fa')).fa;
    if (current === 'ar') return (await import('./i18n.ar')).ar;
    if (current === 'de') return (await import('./i18n.de')).de;
    if (current === 'es') return (await import('./i18n.es')).es;
    if (current === 'tr') return (await import('./i18n.tr')).tr;
    return undefined;
  } catch {
    return undefined;
  }
}
const dictionary = await load();

if (typeof document !== 'undefined') {
  document.documentElement.lang = current;
  document.documentElement.dir = RTL.has(current) ? 'rtl' : 'ltr';
}

export const language = (): Language => current;
export const isRtl = (): boolean => RTL.has(current);
/** The reading direction of the app, for components that take it as a prop. */
export const direction = (): 'ltr' | 'rtl' => (RTL.has(current) ? 'rtl' : 'ltr');

/**
 * The language for dates and times, so "5 minutes ago" and "Monday" match the rest of the app.
 * English follows the device, as before. Arabic keeps the digits 0 to 9, like its words here do.
 */
export const locale = (): string | undefined =>
  current === 'en' ? undefined : current === 'ar' ? 'ar-u-nu-latn' : current;

/** Normalize the digits written by Persian and Arabic keyboards before parsing a number. */
export function latinDigits(value: string): string {
  return value.replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

const rtl = RTL.has(current);
const LATIN = /[A-Za-z]/;

/**
 * The text in the chosen language, or as given when it has no translation.
 *
 * In a right-to-left language an untranslated English line is wrapped in invisible marks
 * (U+2066 and U+2069) that keep it left to right, so its full stop or question mark stays
 * at its end and does not jump to the other side.
 */
export function t(text: string): string {
  const translated = dictionary?.[text];
  if (translated !== undefined) return translated;
  return rtl && LATIN.test(text) ? `\u2066${text}\u2069` : text;
}

/**
 * A sentence with values in it: `tf('Open photo {n} of {total}', { n: 2, total: 5 })`.
 * The whole sentence is the key, so each language can put the values where they belong.
 * In a right-to-left language each value is kept in one piece (U+2068 and U+2069), so a
 * name or a number in other letters does not reorder the words around it.
 */
export function tf(text: string, values: Record<string, string | number>): string {
  return t(text).replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!(name in values)) return whole;
    const value = String(values[name]);
    return rtl ? `\u2068${value}\u2069` : value;
  });
}

/** Save the choice and start the app again in it. */
export function setLanguage(next: Language): void {
  if (next === current) return;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    return;
  }
  location.reload();
}
