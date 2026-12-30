import { useSeoMeta } from '@unhead/react';
import { Loader2, Paintbrush, Pencil, RotateCcw, Send, SquareArrowOutUpRight, UserRound, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { AuthorName } from '@/components/chat/UserAvatar';
import { HeaderAction } from '@/components/HeaderAction';
import { FeedEmpty, RetryButton } from '@/components/social/FeedList';
import { SocialHeader } from '@/components/social/SocialLayout';
import { ThemeCard } from '@/components/themes/ThemeCard';
import { ThemeEditor } from '@/components/themes/ThemeEditor';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useProfileTheme, useThemeActions, useThemeGallery } from '@/hooks/useThemes';
import { useToast } from '@/hooks/useToast';
import { t } from '@/lib/i18n';
import { pageScrollSurface } from '@/lib/keptPages';
import { addressRoute, parseAddress } from '@/lib/social/library';
import { BRAND_PRESETS, THEME_PRESETS } from '@/lib/social/themePresets';
import { type LookTheme, sameTheme, wornTheme } from '@/lib/social/themes';
import { visitTheme } from '@/lib/themeStage';

const GRID = 'grid grid-cols-2 gap-3 sm:grid-cols-3';
const PAGE = 24;

/** Looks for the app and for one's profile: ready ones, other people's, and one's own. A tap tries one on. */
export default function ThemesPage() {
  const { user } = useCurrentUser();
  const { settings } = useChatSettings();
  const gallery = useThemeGallery();
  const profile = useProfileTheme(user?.pubkey);
  const { wearInApp, wearOnProfile, share } = useThemeActions();
  const { toast } = useToast();
  const [trying, setTrying] = useState<LookTheme>();
  const [editing, setEditing] = useState(false);
  const [shown, setShown] = useState(PAGE);
  useSeoMeta({ title: t('Looks · nostr.buzz') });
  // On show only while this page is: a kept page's effects stop when it is put away.
  useEffect(() => trying && visitTheme(trying), [trying]);

  const stop = () => {
    setTrying(undefined);
    setEditing(false);
  };
  const failed = () => toast({ title: t('Could not save'), variant: 'destructive' });
  const busy = wearOnProfile.isPending || share.isPending;
  const title = trying?.title?.trim();
  // The look's own page: answers, zaps and sharing.
  const address = parseAddress(trying?.credit?.address);
  const page = address && addressRoute(address);

  const actions = trying && (
    <div className="flex flex-wrap items-center gap-2 max-sm:gap-1">
      <Button type="button" className="rounded-full pointer-coarse:h-11 max-sm:px-3 max-sm:[&>svg]:hidden" onClick={() => { wearInApp(trying); toast({ title: t('The app wears this look now.') }); stop(); }}><Paintbrush /> {t('Use in the app')}</Button>
      {user && (
        <Button type="button" variant="secondary" className="rounded-full pointer-coarse:h-11 max-sm:px-3 max-sm:[&>svg]:hidden" disabled={busy || !profile.ready || sameTheme(trying, profile.theme)}
          onClick={() => wearOnProfile.mutate({ theme: trying, current: profile.event }, { onSuccess: () => toast({ title: t('Your profile has this look now.') }), onError: failed })}>
          {wearOnProfile.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <UserRound />} {t('Use on my profile')}
        </Button>
      )}
      {editing && user && (
        <Button type="button" variant="secondary" className="rounded-full pointer-coarse:h-11" disabled={busy || !title || !!trying.credit}
          onClick={() => share.mutate({ ...trying, title: title! }, { onSuccess: () => toast({ title: t('Shared with everyone') }), onError: failed })}>
          {share.isPending ? <Loader2 className="motion-safe:animate-spin" /> : <Send />} {t('Share look')}
        </Button>
      )}
      {!editing && <Button type="button" variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label={t('Edit')} title={t('Edit')} onClick={() => { setEditing(true); pageScrollSurface().scrollTo({ top: 0, behavior: 'smooth' }); }}><Pencil /></Button>}
      {!editing && page && <Button asChild variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11"><Link to={page} aria-label={t('Open')} title={t('Open')}><SquareArrowOutUpRight /></Link></Button>}
      <Button type="button" variant="ghost" size="icon" className="ms-auto rounded-full" aria-label={t('Close')} title={t('Close')} onClick={stop}><X /></Button>
    </div>
  );

  return (
    <>
      <SocialHeader ownAction>
        <div className="flex h-14 items-center justify-between gap-2 px-4">
          <h1 className="font-display text-xl font-bold">{t('Looks')}</h1>
          <HeaderAction icon={Pencil} label={t('New look')} onClick={() => { setTrying((current) => current ?? { ...THEME_PRESETS[0], title: '' }); setEditing(true); }} />
        </div>
      </SocialHeader>
      <div className="space-y-8 px-4 pt-4 pb-28">
        {editing && trying && <ThemeEditor theme={trying} onChange={setTrying} />}

        {!editing && (settings.look || profile.theme) && (
          <div className="flex flex-wrap gap-2">
            {settings.look && <Button type="button" variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => wearInApp(undefined)}><RotateCcw /> {t('Usual look in the app')}</Button>}
            {profile.theme && <Button type="button" variant="secondary" size="sm" className="rounded-full pointer-coarse:h-11" disabled={busy} onClick={() => wearOnProfile.mutate({ theme: undefined, current: profile.event }, { onError: failed })}><RotateCcw /> {t('Usual look on my profile')}</Button>}
          </div>
        )}

        <section aria-label="Nostr Buzz">
          <ul className="grid gap-3 sm:grid-cols-2">
            {BRAND_PRESETS.map((theme) => <ThemeCard key={theme.title} large theme={theme} title={t(theme.title)} selected={sameTheme(theme, trying)} onSelect={() => setTrying(theme)} />)}
          </ul>
        </section>

        <section aria-labelledby="ready-looks">
          <h2 id="ready-looks" className="mb-3 font-display text-base font-bold">{t('Ready looks')}</h2>
          <ul className={GRID}>
            {THEME_PRESETS.slice(BRAND_PRESETS.length).map((theme) => <ThemeCard key={theme.title} theme={theme} title={t(theme.title)} selected={sameTheme(theme, trying)} onSelect={() => setTrying(theme)} />)}
          </ul>
        </section>

        <section aria-labelledby="shared-looks">
          <h2 id="shared-looks" className="mb-3 font-display text-base font-bold">{t('From people')}</h2>
          {gallery.isPending ? (
            <div aria-busy="true" role="group" aria-label={t('Loading')} className={GRID}>{[0, 1, 2, 3, 4, 5].map((index) => <Skeleton key={index} className="aspect-[5/5] rounded-2xl" />)}</div>
          ) : gallery.themes.length ? <>
            <ul className={GRID}>
              {gallery.themes.slice(0, shown).map(({ event, theme }) => (
                <ThemeCard key={event.id} theme={theme} title={theme.title!} by={<AuthorName pubkey={event.pubkey} />} selected={sameTheme(theme, trying)} onSelect={() => setTrying(wornTheme(event))} />
              ))}
            </ul>
            {gallery.themes.length > shown && <Button type="button" variant="ghost" className="mt-4 w-full rounded-full" onClick={() => setShown(shown + PAGE)}>{t('Show more')}</Button>}
          </> : <FeedEmpty><p>{gallery.isError ? t('Could not load') : t('No looks yet.')}</p><RetryButton onRetry={() => gallery.refetch()} /></FeedEmpty>}
        </section>
      </div>
      {actions && (
        <div role="toolbar" aria-label={title || t('Look')} className="sticky bottom-3 z-20 mx-3 rounded-3xl border bg-popover p-2 text-popover-foreground shadow-xl shadow-black/15 motion-safe:animate-in motion-safe:slide-in-from-bottom-4 motion-safe:fade-in-0">{actions}</div>
      )}
    </>
  );
}
