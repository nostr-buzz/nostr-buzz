/**
 * Post translation. Where the browser has the built-in Translator and LanguageDetector APIs
 * (on-device models), text never leaves the device. Elsewhere the reader can open the post's
 * text in Google Translate; that only happens when they ask for it.
 */
import { type Language, locale } from '@/lib/i18n';

type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

interface Translator {
  translate(text: string): Promise<string>;
}

interface TranslatorApi {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<Availability>;
  create(options: { sourceLanguage: string; targetLanguage: string }): Promise<Translator>;
}

interface Detector {
  detect(text: string): Promise<{ detectedLanguage: string; confidence: number }[]>;
}

interface DetectorApi {
  availability(): Promise<Availability>;
  create(): Promise<Detector>;
}

const api = globalThis as typeof globalThis & { Translator?: TranslatorApi; LanguageDetector?: DetectorApi };

/** The words of a post, without links, Nostr references and hashtags, which stay as they are. */
export function translatableText(content: string): string {
  return content
    .replace(/(?:https?:\/\/|nostr:)\S+/gi, ' ')
    .replace(/(^|\s)#[\p{L}\p{M}\p{N}_-]+/gu, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

type Group = 'latin' | 'fa' | 'ar' | 'other';

/** A rough guess from the letters alone: enough to know when a post is not in the reader's language. */
function letterGroup(text: string): Group | undefined {
  let latin = 0;
  let arabic = 0;
  let other = 0;
  for (const char of text) {
    if (/\p{Script=Latin}/u.test(char)) latin++;
    else if (/\p{Script=Arabic}/u.test(char)) arabic++;
    else if (/\p{L}/u.test(char)) other++;
  }
  const total = latin + arabic + other;
  if (total < 3) return undefined;
  if (arabic >= latin && arabic >= other) {
    // Letters only Persian uses, then letters only Arabic uses.
    if (/[پچژگ]/u.test(text)) return 'fa';
    if (/[ةيكى]/u.test(text) && !/[ی]/u.test(text)) return 'ar';
    return /[ی]/u.test(text) ? 'fa' : 'ar';
  }
  return latin >= other ? 'latin' : 'other';
}

const GROUP_OF: Record<Language, Group> = { en: 'latin', de: 'latin', es: 'latin', tr: 'latin', fa: 'fa', ar: 'ar' };

/** Whether to offer a translation into `target`. Posts in another script, or Persian next to Arabic, qualify. */
export function needsTranslation(text: string, target: Language): boolean {
  const group = letterGroup(text);
  return !!group && group !== GROUP_OF[target];
}

/**
 * Whether this browser can translate into `target` on the device: it can tell languages apart
 * and has (or can download) a model into `target`, checked from English.
 */
/**
 * Whether the browser has the translation APIs at all. Asking it whether a model is ready makes
 * Chrome print a warning when it is not, so that question waits for the person's tap.
 */
export const hasTranslationApi = (): boolean => !!api.Translator && !!api.LanguageDetector;

export async function canTranslateOnDevice(target: Language): Promise<boolean> {
  const { Translator, LanguageDetector } = api;
  if (!Translator || !LanguageDetector) return false;
  try {
    if (await LanguageDetector.availability() === 'unavailable') return false;
    const from = target === 'en' ? 'es' : 'en';
    return await Translator.availability({ sourceLanguage: from, targetLanguage: target }) !== 'unavailable';
  } catch {
    return false;
  }
}

let detector: Promise<Detector> | undefined;
const translators = new Map<string, Promise<Translator>>();

/**
 * Translate on the device. `null` when the browser can't: no API, an unknown language, or a
 * language pair it has no model for. The first use of a pair may download its model.
 */
export async function translateOnDevice(text: string, target: Language): Promise<{ text: string; from: string } | null> {
  const { Translator, LanguageDetector } = api;
  if (!Translator || !LanguageDetector) return null;
  const detecting = await LanguageDetector.availability();
  if (detecting === 'unavailable') return null;
  // A model that still has to download needs a tap or key first: asked for without one, the
  // browser refuses and logs an error. Wait for the next request made by hand.
  if (detecting !== 'available' && !detector && !navigator.userActivation?.isActive) return null;
  detector ??= LanguageDetector.create();
  detector.catch(() => { detector = undefined; });
  const [best] = await (await detector).detect(text);
  const from = best?.detectedLanguage?.split('-')[0];
  if (!from || from === 'und' || best.confidence < 0.4) return null;
  if (from === target) return { text, from };
  const pair = { sourceLanguage: from, targetLanguage: target };
  const translating = await Translator.availability(pair);
  if (translating === 'unavailable') return null;
  const key = `${from}>${target}`;
  let translator = translators.get(key);
  if (!translator && translating !== 'available' && !navigator.userActivation?.isActive) return null;
  if (!translator) {
    translator = Translator.create(pair);
    translators.set(key, translator);
    // A failed model download can be tried again later.
    translator.catch(() => translators.delete(key));
  }
  return { text: await (await translator).translate(text), from };
}

/**
 * A translator between two known languages on the device, for text that arrives on its own such as
 * live captions. `null` when the browser has none for the pair. A pair whose model has to download
 * first waits for the person's next tap or key, which browsers ask for before downloading.
 */
export function pairTranslator(from: string, to: string): Promise<Translator | null> {
  const { Translator } = api;
  if (!Translator) return Promise.resolve(null);
  const key = `${from}>${to}`;
  let translator = translators.get(key);
  if (!translator) {
    translator = (async () => {
      const pair = { sourceLanguage: from, targetLanguage: to };
      const availability = await Translator.availability(pair);
      if (availability === 'unavailable') throw new Error('No model for this pair');
      if (availability !== 'available' && !navigator.userActivation?.isActive) {
        await new Promise<void>(resolve => {
          const go = () => {
            document.removeEventListener('pointerdown', go, true);
            document.removeEventListener('keydown', go, true);
            resolve();
          };
          document.addEventListener('pointerdown', go, true);
          document.addEventListener('keydown', go, true);
        });
      }
      return Translator.create(pair);
    })();
    translators.set(key, translator);
    translator.catch(() => translators.delete(key));
  }
  return translator.catch(() => null);
}

/** Whether this browser can translate from `from` (or, unknown, from some language) into `to` on the device. */
export async function canTranslatePair(from: string | undefined, to: string): Promise<boolean> {
  const { Translator } = api;
  if (!Translator) return false;
  try {
    return await Translator.availability({ sourceLanguage: from ?? (to === 'en' ? 'es' : 'en'), targetLanguage: to }) !== 'unavailable';
  } catch {
    return false;
  }
}

/** The same text in Google Translate, for browsers that can't translate on their own. */
export function webTranslateUrl(text: string, target: Language): string {
  const params = new URLSearchParams({ sl: 'auto', tl: target, text: text.slice(0, 4000), op: 'translate' });
  return `https://translate.google.com/?${params}`;
}

/** "English", "انگلیسی", in the app's language. */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(locale(), { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}
