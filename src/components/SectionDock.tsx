import { MessageCircle, Newspaper, Video, Wallet } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';

import { SocialBottomNav } from '@/components/social/SocialBottomNav';
import { useSectionCounts } from '@/hooks/useSectionCounts';
import { t } from '@/lib/i18n';
import { sectionHref } from '@/lib/keptPages';

export type Section = 'messenger' | 'social' | 'meeting' | 'wallet';

const PATHS: Record<Section, string> = { messenger: '/', social: '/social', meeting: '/meeting', wallet: '/wallet' };

/**
 * The four sections of nostr.buzz as one bar at the bottom of a phone screen: the same bar,
 * in the same place, in Messages, Meeting, Wallet and Settings, with what is waiting in each.
 * Social has its own bar of the same shape, with its pages. `current` is omitted on a page
 * that belongs to none of the four (Settings). `accessory` is a round action beside the bar.
 */
export function SectionDock({ current, accessory, scrollViewport }: { current?: Section; accessory?: ReactNode; scrollViewport?: RefObject<HTMLElement | null> }) {
  const counts = useSectionCounts();
  return (
    <SocialBottomNav
      label={t('Sections')}
      items={[
        { to: PATHS.messenger, href: sectionHref('messenger'), label: t('Messages'), icon: MessageCircle, badge: counts.messenger },
        { to: PATHS.social, href: sectionHref('social'), label: t('Social'), icon: Newspaper, badge: counts.social },
        { to: PATHS.meeting, label: t('Meeting'), icon: Video },
        { to: PATHS.wallet, label: t('Wallet'), icon: Wallet },
      ]}
      activePath={current ? PATHS[current] : ''}
      accessory={accessory}
      scrollViewport={scrollViewport}
    />
  );
}
