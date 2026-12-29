import { useState } from 'react';

import { useTheirList } from '@/hooks/useClosePeople';
import { tf } from '@/lib/i18n';
import { readStreak, STREAK, streakDays, streakLives } from '@/lib/social/streak';

/** "🔥 12" beside a name: days in a row with something posted. Gone when the streak is. */
export function StreakChip({ pubkey }: { pubkey: string }) {
  const streak = readStreak(useTheirList(STREAK, pubkey).data);
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  if (!streak || !streakLives(streak, now)) return null;
  const days = streakDays(streak);
  if (days < 2) return null;
  const label = tf('{n} days in a row', { n: days.toLocaleString() });
  return (
    <span title={label} className="inline-flex items-center gap-1 rounded-md bg-orange-500/15 px-1.5 py-0.5 text-xs font-medium text-foreground/80 tabular-nums">
      <span aria-hidden="true">🔥</span><span className="sr-only">{label}</span><span aria-hidden="true">{days.toLocaleString()}</span>
    </span>
  );
}
