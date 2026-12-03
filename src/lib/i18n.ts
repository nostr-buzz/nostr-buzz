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
export type Language = 'en' | 'fa';

export const LANGUAGES: { id: Language; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'fa', name: 'فارسی' },
];

const STORAGE_KEY = 'nostr-buzz:language';
const RTL: ReadonlySet<Language> = new Set<Language>(['fa']);

function stored(): Language {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'fa' ? 'fa' : 'en';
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
  if (current !== 'fa') return undefined;
  try {
    return (await import('./i18n.fa')).fa;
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

/** The text in the chosen language, or as given when it has no translation. */
export function t(text: string): string {
  return dictionary?.[text] ?? text;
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
