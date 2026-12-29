import { Link } from 'react-router-dom';

import { BeeMark, Wordmark } from '@/components/brand/Brand';
import { ThemeCard } from '@/components/themes/ThemeCard';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useThemeActions } from '@/hooks/useThemes';
import { openSignIn } from '@/lib/globalSignIn';
import { t } from '@/lib/i18n';
import { THEME_PRESETS } from '@/lib/social/themePresets';
import { themeTags } from '@/lib/social/themes';

/** What a visitor without an account sees above the feed: what this is, and looks to try with one tap. */
export function GuestWelcome() {
  const { settings } = useChatSettings();
  const { wearInApp } = useThemeActions();
  return (
    <section aria-label={t('Welcome')} className="relative isolate overflow-hidden border-b pt-10 pb-1">
      <div aria-hidden="true" className="pointer-events-none absolute start-1/2 -top-24 -z-10 size-72 -translate-x-1/2 rounded-full bg-primary/20 blur-3xl rtl:translate-x-1/2" />
      <div className="flex flex-col items-center px-6 text-center">
        <BeeMark className="size-16" />
        <h2 className="mt-3 text-4xl"><Wordmark /></h2>
        <p className="mt-2 text-lg text-muted-foreground">{t('Your people, your posts, your own look.')}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <Button type="button" size="lg" className="min-w-32 rounded-full" onClick={openSignIn}>{t('Join')}</Button>
          <Button asChild size="lg" variant="secondary" className="min-w-32 rounded-full"><Link to="/">{t('About')}</Link></Button>
        </div>
      </div>
      <div className="mt-8 mb-2 flex items-center justify-between px-4 sm:px-6">
        <h3 className="font-display text-base font-bold">{t('Try a look')}</h3>
        <Link to="/social/themes" className="rounded text-sm font-semibold text-amber-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:text-amber-400">{t('All looks')}</Link>
      </div>
      <ScrollArea axis="x">
        <ul className="flex w-max gap-3 px-4 pt-1 pb-2 sm:px-6">
          {THEME_PRESETS.map((theme) => {
            const worn = settings.look === JSON.stringify(themeTags(theme));
            return <ThemeCard key={theme.title} className="w-36 shrink-0" theme={theme} title={t(theme.title)} selected={worn} onSelect={() => wearInApp(worn ? undefined : theme)} />;
          })}
        </ul>
      </ScrollArea>
    </section>
  );
}
