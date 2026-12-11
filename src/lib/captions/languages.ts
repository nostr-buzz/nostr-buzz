import { language as appLanguage } from '@/lib/i18n';

/** Languages offered for live captions (Whisper knows these well), each named in itself. */
export const CAPTION_LANGUAGES = {
  en: 'English',
  fa: 'فارسی',
  ar: 'العربية',
  tr: 'Türkçe',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  it: 'Italiano',
  pt: 'Português',
  nl: 'Nederlands',
  ru: 'Русский',
  uk: 'Українська',
  hi: 'हिन्दी',
  ur: 'اردو',
  id: 'Bahasa Indonesia',
  zh: '中文',
  ja: '日本語',
  ko: '한국어',
} as const;

export type CaptionLanguage = keyof typeof CAPTION_LANGUAGES;

export const CAPTION_LANGUAGE_CODES = Object.keys(CAPTION_LANGUAGES) as CaptionLanguage[];

/** The language to caption in: the one chosen, or else the app's own. */
export function captionLanguage(chosen: CaptionLanguage | ''): CaptionLanguage {
  return chosen || appLanguage();
}
