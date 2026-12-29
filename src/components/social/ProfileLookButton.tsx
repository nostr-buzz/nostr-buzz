import { Check, EyeOff, Palette, Paintbrush, UserRound } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { AuthorName } from '@/components/chat/UserAvatar';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useProfileTheme, useThemeActions } from '@/hooks/useThemes';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { sameTheme, wornTheme } from '@/lib/social/themes';
import { cn } from '@/lib/utils';

/** On a profile with a look of its own: wear it too, or stop seeing other people's looks. */
export function ProfileLookButton({ pubkey, mine, className }: { pubkey: string; mine: boolean; className?: string }) {
  const { user } = useCurrentUser();
  const { theme, event } = useProfileTheme(pubkey);
  const own = useProfileTheme(user?.pubkey);
  const { settings, updateSettings } = useChatSettings();
  const { wearInApp, wearOnProfile } = useThemeActions();
  const { toast } = useToast();
  const navigate = useNavigate();
  if (!theme && !mine) return null;
  // Theirs comes with the name of whoever made it.
  const wearable = event ? wornTheme(event) : theme;
  const worn = !!theme && sameTheme(theme, own.theme);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={t('Look')} title={t('Look')}
          className={cn('grid size-9 place-items-center rounded-full bg-popover text-popover-foreground shadow-md shadow-black/15 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-safe:transition-transform motion-safe:hover:scale-105 pointer-coarse:size-11', className)}>
          <Palette aria-hidden="true" className="size-[18px] text-amber-700 dark:text-amber-400" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        {theme && (
          <DropdownMenuLabel className="max-w-64">
            <span className="block truncate" dir="auto">{theme.title ?? t('Look')}</span>
            {theme.credit && theme.credit.pubkey !== pubkey && <span className="block truncate text-xs font-normal text-muted-foreground">{t('From')} <AuthorName pubkey={theme.credit.pubkey} /></span>}
          </DropdownMenuLabel>
        )}
        {mine && <DropdownMenuItem onSelect={() => navigate('/social/themes')}><Paintbrush /> {t('Change look')}</DropdownMenuItem>}
        {!mine && wearable && <>
          <DropdownMenuItem onSelect={() => { wearInApp(wearable); toast({ title: t('The app wears this look now.') }); }}><Paintbrush /> {t('Use in the app')}</DropdownMenuItem>
          {user && (
            <DropdownMenuItem disabled={worn || !own.ready || wearOnProfile.isPending}
              onSelect={() => wearOnProfile.mutate({ theme: wearable, current: own.event }, {
                onSuccess: () => toast({ title: t('Your profile has this look now.') }), onError: () => toast({ title: t('Could not save'), variant: 'destructive' }),
              })}>
              {worn ? <Check /> : <UserRound />} {t('Use on my profile')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => navigate('/social/themes')}><Palette /> {t('All looks')}</DropdownMenuItem>
        </>}
        {!mine && <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => updateSettings({ profileThemes: !settings.profileThemes })}><EyeOff /> {settings.profileThemes ? t("Hide people's looks") : t("Show people's looks")}</DropdownMenuItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
