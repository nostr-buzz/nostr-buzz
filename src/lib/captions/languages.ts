import { language as appLanguage } from '@/lib/i18n';
import type { CaptionLanguage } from './codes';

export { CAPTION_LANGUAGES, CAPTION_LANGUAGE_CODES, type CaptionLanguage } from './codes';

/** The language people speak: the one chosen, 'auto' to find out per sentence, or else the app's own. */
export function captionLanguage(chosen: CaptionLanguage | '' | 'auto'): CaptionLanguage | 'auto' {
  return chosen || appLanguage();
}
