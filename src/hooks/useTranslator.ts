import { useMemo } from 'react';

import { language } from '@/lib/i18n';
import { hasTranslationApi, needsTranslation, translatableText } from '@/lib/translate';

/**
 * Whether `text` is in another language than the app's, and whether this browser can translate
 * it on the device.
 */
export function useTranslator(text: string | undefined) {
  const target = language();
  const source = useMemo(() => text ? translatableText(text) : '', [text]);
  const offered = useMemo(() => !!source && needsTranslation(source, target), [source, target]);
  // With the APIs present the button tries on the device first, and falls back to the web link
  // when the browser has no model for the language.
  const onDevice = hasTranslationApi();
  return { offered, onDevice, source, target };
}
