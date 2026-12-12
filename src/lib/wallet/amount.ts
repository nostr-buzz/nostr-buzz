import { latinDigits } from '@/lib/i18n';

/** Zero means the entire entry is invalid. Never truncate or strip a decimal separator. */
export function wholeSats(input: string, maximum = 999_999_999): number {
  const text = latinDigits(input.trim());
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:٬\d{3})+)$/.test(text)) return 0;
  const sats = Number(text.replace(/[,٬]/g, ''));
  return sats > 0 && sats <= maximum && Number.isSafeInteger(sats * 1000) ? sats : 0;
}
