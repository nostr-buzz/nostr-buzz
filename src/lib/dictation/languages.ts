import { language as appLanguage } from '@/lib/i18n';

/** What Whisper large-v3 writes, by its own codes. */
const CODES = ('af am ar as az ba be bg bn bo br bs ca cs cy da de el en es et eu fa fi fo fr gl gu ha haw he hi hr ht hu hy id is it ja jw ka kk km kn ko la lb ln lo lt lv '
  + 'mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru sa sd si sk sl sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi yi yo yue zh').split(' ');
/** Whisper's older names, as the web spells them. */
const STANDARD: Record<string, string> = { jw: 'jv', tl: 'fil' };

const named = (code: string, language: string) => {
  try {
    return new Intl.DisplayNames([language], { type: 'language' }).of(STANDARD[code] ?? code) ?? code;
  } catch {
    return code;
  }
};

/** The languages this person uses: the app's, then those of their browser. */
export function ownLanguages(): string[] {
  const spoken = navigator.languages.map(tag => tag.toLowerCase().replace(/-.*/, ''));
  return [...new Set([appLanguage(), ...spoken])].filter(code => CODES.includes(code));
}

/** Every language that can be spoken, the person's own first, each under its own name. */
export function spokenLanguages(): { value: string; label: string; description?: string; keywords: string[] }[] {
  const own = ownLanguages();
  const rest = CODES.filter(code => !own.includes(code)).map(code => ({ code, name: named(code, appLanguage()) }))
    .sort((a, b) => a.name.localeCompare(b.name, appLanguage())).map(({ code }) => code);
  return [...own, ...rest].map(code => {
    const self = named(code, STANDARD[code] ?? code);
    const here = named(code, appLanguage());
    return { value: code, label: self, description: here.toLocaleLowerCase() === self.toLocaleLowerCase() ? undefined : here, keywords: [code, here, named(code, 'en')] };
  });
}

/** With a country, as the browser's own speech service wants it: the person's, or else where it is most spoken. */
export function speechTag(code: string): string {
  const own = navigator.languages.find(tag => tag.includes('-') && tag.toLowerCase().startsWith(`${code}-`));
  if (own) return own;
  try {
    const { language, region } = new Intl.Locale(STANDARD[code] ?? code).maximize();
    return region ? `${language}-${region}` : language;
  } catch {
    return code;
  }
}

export const englishName = (code: string) => named(code, 'en');
