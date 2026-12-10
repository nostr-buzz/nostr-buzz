import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { language } from '@/lib/i18n';
import { canTranslateOnDevice, needsTranslation, translatableText } from '@/lib/translate';

/**
 * Whether `text` is in another language than the app's, and whether this browser can translate
 * it on the device (asked once for the whole app, and only when some text needs it).
 */
export function useTranslator(text: string | undefined) {
  const target = language();
  const source = useMemo(() => text ? translatableText(text) : '', [text]);
  const offered = useMemo(() => !!source && needsTranslation(source, target), [source, target]);
  const { data: onDevice = false } = useQuery({
    queryKey: ['translate-on-device', target],
    queryFn: () => canTranslateOnDevice(target),
    enabled: offered,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return { offered, onDevice, source, target };
}
