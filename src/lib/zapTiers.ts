import { t } from '@/lib/i18n';

export type ZapTierId = 'thanks' | 'coffee' | 'fire' | 'rocket' | 'gem' | 'legend';

/** A ready zap: its amount, a short name, and the message it writes when picked. */
export interface ZapTier {
  id: ZapTierId;
  sats: number;
  name: string;
  message: string;
}

export const ZAP_TIERS: readonly ZapTier[] = [
  { id: 'thanks', sats: 21, name: t('Thanks'), message: t('Thanks for sharing! 🙏') },
  { id: 'coffee', sats: 100, name: t('Coffee'), message: t('A coffee on me ☕') },
  { id: 'fire', sats: 500, name: t('Fire'), message: t('This is fire! 🔥') },
  { id: 'rocket', sats: 1000, name: t('Rocket'), message: t('To the moon! 🚀') },
  { id: 'gem', sats: 5000, name: t('Gem'), message: t('A real gem 💎') },
  { id: 'legend', sats: 21000, name: t('Legend'), message: t('Legendary! 👑') },
];

export function zapTier(sats: number): ZapTier | undefined {
  return ZAP_TIERS.find((tier) => tier.sats === sats);
}

/** True when the text is one of the tiers' own messages (so picking another tier may replace it). */
export function isTierMessage(text: string): boolean {
  const trimmed = text.trim();
  return ZAP_TIERS.some((tier) => tier.message === trimmed);
}

/** How big a zap feels, from 0 (21 sats or less) to 1 (21,000 sats or more), on a log scale. */
export function zapPower(sats: number): number {
  return Math.min(1, Math.max(0, Math.log(sats / 21) / Math.log(1000)));
}
