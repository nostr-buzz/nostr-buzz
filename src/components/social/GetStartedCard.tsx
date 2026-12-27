import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { BellRing, Camera, Check, Feather, Inbox, Loader2, Sparkles, UserPlus, X } from 'lucide-react';
import { type ComponentProps, type ReactNode, useId, useState } from 'react';
import { Link } from 'react-router-dom';

import { EditProfileDialog } from '@/components/chat/EditProfileDialog';
import { InstallHelpDialog } from '@/components/InstallHelpDialog';
import { WelcomeDialog } from '@/components/social/WelcomeDialog';
import { Button } from '@/components/ui/button';
import { useAuthor } from '@/hooks/useAuthor';
import { useFollows } from '@/hooks/useFollows';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useFollowedTopics } from '@/hooks/useLists';
import { useInboxSetup, usePushSetup } from '@/hooks/useSetupStatus';
import { useSocialRelays } from '@/hooks/useSocial';
import { useToast } from '@/hooks/useToast';
import { locale, t, tf } from '@/lib/i18n';
import { NEW_POST_EVENT } from '@/lib/shortcuts';
import { focusHomeComposer } from '@/lib/social/homeComposer';
import { welcomeSeen, welcomeWaiting } from '@/lib/social/interests';
import { NOTE } from '@/lib/social/notes';
import { POLL } from '@/lib/social/polls';
import { queryRelays } from '@/lib/social/queryRelays';
import { cn } from '@/lib/utils';

/** Enough people for the Following timeline to feel alive. */
const FOLLOW_GOAL = 5;

const count = (value: number) => new Intl.NumberFormat(locale()).format(value);

/** Whether this person has published a post or a poll yet. */
function useHasPosted(pubkey: string) {
  const { nostr } = useNostr();
  const relays = useSocialRelays(true);
  return useQuery({
    // Under the profile feed's key: publishing a post refreshes that, and so this too.
    queryKey: ['social', 'profile-feed', 'has-posted', pubkey, relays],
    queryFn: async ({ signal }) => {
      const events = await queryRelays(nostr, relays, [{ kinds: [NOTE, POLL], authors: [pubkey], limit: 1 }], signal, { max: 5000 });
      return events.some((event) => event.pubkey === pubkey);
    },
    staleTime: 10 * 60 * 1000,
  });
}

interface Step {
  key: string;
  icon: ReactNode;
  label: string;
  hint: string;
  done: boolean;
  /** One tap to do it; `next` marks the first step still to do, which gets the filled button. */
  action?: (next: boolean) => ReactNode;
}

function StepButton({ next, ...props }: { next: boolean } & ComponentProps<typeof Button>) {
  return <Button size="sm" variant={next ? 'default' : 'outline'} {...props} className={cn('min-w-20 rounded-full px-4', props.className)} />;
}

/**
 * The first few things that make the app feel like one's own, at the top of Home for a new
 * account: a face, people to follow, a first post, an inbox and notifications. Each shows a
 * check once done, or does the step in one tap. It can be hidden, and stays away once all are done.
 */
export function GetStartedCard({ pubkey }: { pubkey: string }) {
  const { toast } = useToast();
  const author = useAuthor(pubkey);
  const follows = useFollows(pubkey);
  const posted = useHasPosted(pubkey);
  const inbox = useInboxSetup();
  const push = usePushSetup();
  const [hidden, setHidden] = useLocalStorage(`nostr:get-started-hidden:${pubkey}`, false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [installHelp, setInstallHelp] = useState(false);
  const [welcome, setWelcome] = useState(() => welcomeWaiting(pubkey));
  const topics = useFollowedTopics();
  const [shown, setShown] = useState<boolean>();
  const titleId = useId();

  const metadata = author.data?.metadata;
  const following = follows.data?.length ?? 0;

  const enableInbox = () => inbox.enable({
    onSuccess: () => toast({ title: t('Inbox is on 🐝') }),
    onError: (error) => toast({ title: t('Could not publish inbox'), description: error.message, variant: 'destructive' }),
  });
  const enablePush = async () => {
    const permission = await push.enable();
    if (permission === 'granted') toast({ title: t('Notifications are on 🐝') });
    else if (permission === 'denied') toast({ title: t('Notifications are blocked'), description: t('Allow them in your browser settings.'), variant: 'destructive' });
  };

  const steps: Step[] = [
    {
      key: 'profile',
      icon: <Camera className="size-5" />,
      label: t('Add a name and photo'),
      hint: t('So people know it\'s you.'),
      done: !!(metadata?.name?.trim() || metadata?.display_name?.trim()) && !!metadata?.picture?.trim(),
      action: (next) => <StepButton next={next} onClick={() => setEditingProfile(true)}>{t('Edit')}</StepButton>,
    },
    {
      key: 'interests',
      icon: <Sparkles className="size-5" />,
      label: t('Pick what you like'),
      hint: t('Topics and people for you.'),
      done: topics.length > 0,
      action: (next) => <StepButton next={next} onClick={() => setWelcome(true)}>{t('Pick')}</StepButton>,
    },
    {
      key: 'follow',
      icon: <UserPlus className="size-5" />,
      label: tf('Follow {count} people', { count: count(FOLLOW_GOAL) }),
      hint: following > 0
        ? tf('{done} of {total} so far.', { done: count(following), total: count(FOLLOW_GOAL) })
        : t('Fill your timeline.'),
      done: following >= FOLLOW_GOAL,
      action: (next) => <StepButton next={next} asChild><Link to="/social/packs">{t('Find people')}</Link></StepButton>,
    },
    {
      key: 'post',
      icon: <Feather className="size-5" />,
      label: t('Write your first post'),
      hint: t('Say hello to Nostr.'),
      done: posted.data === true,
      action: (next) => <StepButton next={next} onClick={() => { if (!focusHomeComposer()) window.dispatchEvent(new Event(NEW_POST_EVENT, { cancelable: true })); }}>{t('Write')}</StepButton>,
    },
    {
      key: 'inbox',
      icon: <Inbox className="size-5" />,
      label: t('Turn on your inbox'),
      hint: inbox.state === 'unknown' ? t('Couldn\'t check. Your relays didn\'t answer.') : t('So people can message you.'),
      done: inbox.state === 'on',
      action: (next) => inbox.state === 'checking'
        ? <Loader2 aria-label={t('Loading')} className="size-5 text-muted-foreground motion-safe:animate-spin" />
        : inbox.state === 'unknown'
        ? <StepButton next={false} variant="ghost" onClick={inbox.retry}>{t('Try again')}</StepButton>
        : (
          <StepButton next={next} onClick={enableInbox} disabled={inbox.enabling}>
            {inbox.enabling && <Loader2 className="motion-safe:animate-spin" />}{t('Turn on')}
          </StepButton>
        ),
    },
    // A browser without notifications can't do this step, so it isn't asked for.
    ...(push.state === 'unsupported' ? [] : [{
      key: 'push',
      icon: <BellRing className="size-5" />,
      label: t('Turn on notifications'),
      hint: push.state === 'denied' || push.state === 'blocked'
        ? t('Blocked. Allow notifications in your browser settings.')
        : push.state === 'install' ? t('Add the app to your Home Screen first.')
        : t('Hear about new messages.'),
      // Connecting, or on with the server briefly away: either way the person said yes.
      done: push.state === 'on' || push.state === 'local' || push.state === 'connecting' || push.state === 'error',
      action: push.state === 'off'
        ? (next: boolean) => (
          <StepButton next={next} onClick={() => void enablePush()} disabled={push.asking}>
            {push.asking && <Loader2 className="motion-safe:animate-spin" />}{t('Turn on')}
          </StepButton>
        )
        : push.state === 'install'
          ? (next: boolean) => <StepButton next={next} onClick={() => setInstallHelp(true)}>{t('Show me')}</StepButton>
          : undefined,
    }]),
  ];

  const done = steps.filter((step) => step.done).length;
  const total = steps.length;
  const allDone = done === total;
  // Decided once, when every answer is first in: an account that is already set up never sees the
  // card, and a card on screen stays while a check runs again (a refetch must not take it away).
  const settled = !author.isPending && !follows.isPending && !posted.isPending && inbox.state !== 'checking';
  // Accounts set up before the interests step existed are not asked again for it alone.
  if (settled && shown === undefined) setShown(steps.some((step) => !step.done && step.key !== 'interests'));

  const welcomeDialog = welcome && <WelcomeDialog onClose={() => { welcomeSeen(pubkey); setWelcome(false); }} />;
  if (hidden || !shown) return welcomeDialog || null;
  const nextKey = steps.find((step) => !step.done)?.key;
  const progress = tf('{done} of {total} done', { done: count(done), total: count(total) });

  return (
    <section aria-labelledby={titleId} className="border-b px-4 py-4 sm:px-6">
      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-1">
        <div className="flex items-start gap-3 px-4 pt-4 pb-3">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="font-display text-lg leading-tight font-bold">
              {allDone ? t('You\'re all set 🐝') : t('Get started')}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{allDone ? t('Enjoy the buzz.') : progress}</p>
            <div role="img" aria-label={progress} className="mt-2.5 flex gap-1">
              {steps.map((step) => (
                <span key={step.key} className={cn('h-1.5 flex-1 rounded-full motion-safe:transition-colors motion-safe:duration-500', step.done ? 'bg-emerald-500' : 'bg-muted-foreground/20')} />
              ))}
            </div>
          </div>
          {allDone ? (
            <Button size="sm" className="rounded-full px-4" onClick={() => setHidden(true)}>{t('Done')}</Button>
          ) : (
            <Button variant="ghost" size="icon" className="-me-2 -mt-1 size-11 shrink-0 rounded-full text-muted-foreground" aria-label={t('Hide')} title={t('Hide')} onClick={() => setHidden(true)}>
              <X className="size-5" />
            </Button>
          )}
        </div>
        <ul className="border-t">
          {steps.map((step) => (
            <li key={step.key} className={cn('flex items-center gap-3 border-b px-4 last:border-b-0', step.done ? 'min-h-12 py-2' : 'min-h-16 py-3')}>
              <span aria-hidden="true" className={cn('grid shrink-0 place-items-center rounded-xl motion-safe:transition-colors',
                step.done ? 'size-8 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'size-10 bg-primary/10 text-primary')}>
                {step.done ? <Check className="size-4" strokeWidth={3} /> : step.icon}
              </span>
              <div className="min-w-0 flex-1">
                <p className={cn('font-medium', step.done && 'text-muted-foreground')}>
                  {step.label}
                  {step.done && <span className="sr-only">{` (${t('Done')})`}</span>}
                </p>
                {!step.done && <p aria-live="polite" className="text-sm text-muted-foreground">{step.hint}</p>}
              </div>
              {!step.done && step.action && <div className="shrink-0">{step.action(step.key === nextKey)}</div>}
            </li>
          ))}
        </ul>
      </div>
      <EditProfileDialog open={editingProfile} onOpenChange={setEditingProfile} />
      {welcomeDialog}
      <InstallHelpDialog open={installHelp} onOpenChange={setInstallHelp} />
    </section>
  );
}
