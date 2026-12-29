import type { NostrEvent } from '@nostrify/nostrify';
import { Paintbrush, RotateCcw } from 'lucide-react';
import { useMemo } from 'react';

import { ThemePreview } from '@/components/themes/ThemeCard';
import { Button } from '@/components/ui/button';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useThemeActions, useVisitTheme } from '@/hooks/useThemes';
import { t } from '@/lib/i18n';
import { themeTags, wornTheme } from '@/lib/social/themes';
import { cn } from '@/lib/utils';

/** A look someone shared, in a feed or on its own page (`focus`), which wears it while it is open. */
export function LookCard({ event, focus, className }: { event: NostrEvent; focus?: boolean; className?: string }) {
  const theme = useMemo(() => wornTheme(event), [event]);
  const { settings } = useChatSettings();
  const { wearInApp } = useThemeActions();
  useVisitTheme(focus ? theme : undefined);
  if (!theme) return <p className="mt-1 text-sm text-muted-foreground">{t('Look')}</p>;
  const worn = !!settings.look && settings.look === JSON.stringify(themeTags(theme));
  return (
    <div className={cn('mt-2 overflow-hidden rounded-2xl border bg-card', className)}>
      <ThemePreview theme={theme} className={cn('w-full', focus ? 'aspect-[16/10]' : 'aspect-[2/1]')} />
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1">
          <span className="block text-xs text-muted-foreground">{t('Look')}</span>
          <span dir="auto" className="block truncate font-semibold">{theme.title}</span>
        </span>
        <Button type="button" size="sm" variant={worn ? 'secondary' : 'default'} className="shrink-0 rounded-full pointer-coarse:h-11" onClick={() => wearInApp(worn ? undefined : theme)}>
          {worn ? <RotateCcw /> : <Paintbrush />} {worn ? t('Take off') : t('Use in the app')}
        </Button>
      </div>
    </div>
  );
}
