import { ScrollArea } from '@/components/ui/scroll-area';
import { ArrowLeft, Globe, KeyRound, Layers, ShieldCheck, Zap } from 'lucide-react';
import { generateSecretKey } from 'nostr-tools';
import { useLayoutEffect, useRef, useState } from 'react';

import { LoginPanel } from '@/components/auth/LoginPanel';
import { RecoverStep } from '@/components/auth/RecoverStep';
import { KeyStep, type NewProfile, ProfileStep } from '@/components/auth/SignupSteps';
import { BeeMark, Wordmark } from '@/components/brand/Brand';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface AuthDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

type View = 'welcome' | 'about' | 'profile' | 'key' | 'login' | 'recover';

/** Where the back arrow leads from each view. */
const BACK: Record<View, View | undefined> = {
  welcome: undefined,
  about: 'welcome',
  profile: 'welcome',
  key: 'profile',
  login: 'welcome',
  recover: 'login',
};

/** Joining takes two steps: a profile, then keeping the key. */
const SIGNUP_STEPS = 2;
const SIGNUP_STEP: Partial<Record<View, number>> = { profile: 1, key: 2 };

const PERKS = [
  { icon: ShieldCheck, label: t('Encrypted chats') },
  { icon: KeyRound, label: t('You own it') },
  { icon: Globe, label: t('Any Nostr app') },
];

const FACTS = [
  { icon: Globe, title: t('An open network'), text: t('No company owns it, or you.') },
  { icon: KeyRound, title: t('A key, not a password'), text: t('Your key is your account. Nobody can reset it.') },
  { icon: Layers, title: t('One account, many apps'), text: t('Use the same key in any Nostr app.') },
  { icon: Zap, title: t('Bitcoin built in'), text: t('Send sats and zap posts you like.') },
];

/** Joining and logging in, in one dialog. */
function AuthDialog({ isOpen, onClose }: AuthDialogProps) {
  // Each opening starts over; the last view stays while the dialog animates closed.
  const [session, setSession] = useState(0);
  const [shown, setShown] = useState(isOpen);
  if (isOpen !== shown) {
    setShown(isOpen);
    if (isOpen) setSession((value) => value + 1);
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="auth-dialog gap-0 sm:max-w-md">
        <AuthFlow key={session} open={isOpen} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function AuthFlow({ open, onClose }: { open: boolean; onClose(): void }) {
  const { user } = useCurrentUser();
  // Opened from the account menu to add another account.
  const [adding] = useState(() => !!user);
  const [nav, setNav] = useState<{ view: View; back: boolean }>({ view: 'welcome', back: false });
  // The new account's key, made when joining starts. Nothing is logged in until the last step.
  const [secret, setSecret] = useState<Uint8Array>();
  const [profile, setProfile] = useState<NewProfile>({ name: '', about: '', picture: '', connect: true });

  const { view } = nav;
  const content = useRef<HTMLDivElement>(null);
  const lastView = useRef(view);
  useLayoutEffect(() => {
    if (lastView.current === view) return;
    lastView.current = view;
    content.current?.querySelector<HTMLElement>('[data-slot="dialog-title"]')?.focus({ preventScroll: true });
  }, [view]);
  const previous = BACK[view];
  const step = SIGNUP_STEP[view];

  const go = (next: View) => setNav({ view: next, back: false });
  const goBack = () => {
    if (previous) setNav({ view: previous, back: true });
  };
  const join = () => {
    if (!secret) setSecret(generateSecretKey());
    go('profile');
  };

  const title = view === 'about'
    ? t('What is Nostr?')
    : view === 'profile'
      ? t('Create your profile')
      : view === 'key'
        ? t('Save your key')
        : view === 'recover' ? t('Lost your key?')
        : adding ? t('Log in to another account') : t('Log in');
  const subtitle = step
    ? t('Step {n} of {total}').replace('{n}', String(step)).replace('{total}', String(SIGNUP_STEPS))
    : view === 'recover' ? t('Your recovery friends can help.') : view === 'about' ? t('Nostr in 30 seconds.') : t('Welcome back!');

  return (
    <>
      {previous && (
        <button
          type="button"
          onClick={goBack}
          aria-label={t('Back')}
          className="absolute start-3 top-3 z-10 flex size-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:bg-foreground/15 focus-visible:text-foreground"
        >
          <ArrowLeft className="size-4" />
        </button>
      )}

      <ScrollArea asChild className="flex-1" media="(width < 40rem), (pointer: coarse), (height < 32rem)" key={view}>
        <div
          ref={content}
          className={cn(
            'auth-step flex min-h-0 flex-1 flex-col gap-4 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300',
            nav.back ? 'motion-safe:slide-in-from-start-6' : view !== 'welcome' && 'motion-safe:slide-in-from-end-6',
          )}
        >
          {view === 'welcome' ? (
            <Welcome adding={adding} onJoin={join} onLogin={() => go('login')} onAbout={() => go('about')} />
          ) : (
            <>
              <DialogHeader className="items-center gap-2 px-8 text-center sm:text-center">
                <DialogTitle tabIndex={-1} className="outline-none font-display text-xl font-bold">{title}</DialogTitle>
                {step && (
                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    {Array.from({ length: SIGNUP_STEPS }, (_, index) => (
                      <span
                        key={index}
                        className={cn('h-1.5 rounded-full motion-safe:transition-all motion-safe:duration-300', index < step ? 'w-8 bg-primary' : 'w-4 bg-muted')}
                      />
                    ))}
                  </div>
                )}
                <DialogDescription>{subtitle}</DialogDescription>
              </DialogHeader>

              {view === 'about' && <About onJoin={join} />}
              {view === 'profile' && secret && (
                <ProfileStep secret={secret} profile={profile} onChange={setProfile} onNext={() => go('key')} />
              )}
              {view === 'key' && secret && <KeyStep secret={secret} profile={profile} onDone={onClose} />}
              {view === 'login' && <LoginPanel open={open} onDone={onClose} onLost={() => go('recover')} />}
              {view === 'recover' && <RecoverStep onDone={onClose} />}
            </>
          )}
        </div>
      </ScrollArea>
    </>
  );
}

function Welcome({ adding, onJoin, onLogin, onAbout }: {
  adding: boolean;
  onJoin(): void;
  onLogin(): void;
  onAbout(): void;
}) {
  return (
    <>
      <DialogHeader className="items-center gap-0 pt-3 text-center sm:text-center">
        <div className="relative mb-3">
          <span aria-hidden="true" className="absolute inset-3 rounded-full bg-amber-400/45 blur-2xl dark:bg-amber-400/25" />
          <BeeMark className="bee-hover relative size-24" />
        </div>
        <DialogTitle tabIndex={-1} className="outline-none font-display text-3xl leading-tight font-extrabold tracking-tight">
          {adding ? t('Add an account') : <>{t('Welcome to')} <Wordmark /></>}
        </DialogTitle>
        <DialogDescription className="mt-2 max-w-xs text-base">
          {adding ? t('Create a new one, or log in to another.') : t('Chat, post and pay. No phone or email.')}
        </DialogDescription>
      </DialogHeader>

      {!adding && (
        <DialogBody>
          <ul className="grid grid-cols-3 gap-2">
            {PERKS.map(({ icon: Icon, label }) => (
              <li key={label} className="flex flex-col items-center gap-1.5 rounded-2xl bg-muted/60 px-1.5 py-3 text-center text-xs leading-tight font-medium">
                <span aria-hidden="true" className="grid size-8 place-items-center rounded-full bg-primary/15 text-amber-700 dark:text-amber-300">
                  <Icon className="size-4" />
                </span>
                {label}
              </li>
            ))}
          </ul>
        </DialogBody>
      )}

      <DialogFooter className="flex-col gap-2 sm:flex-col">
        <Button onClick={onJoin} className="h-12 w-full rounded-full text-base font-semibold">
          {t('Create account')}
        </Button>
        <Button variant="outline" onClick={onLogin} className="h-12 w-full rounded-full text-base">
          {t('I have an account')}
        </Button>
        <button
          type="button"
          onClick={onAbout}
          className="mx-auto mt-1 rounded-full px-3 py-1.5 text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {t('What is Nostr?')}
        </button>
      </DialogFooter>
    </>
  );
}

function About({ onJoin }: { onJoin(): void }) {
  return (
    <>
      <DialogBody>
        <ul className="space-y-2.5">
          {FACTS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex items-start gap-3 rounded-2xl border bg-card p-3.5">
              <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/15 text-amber-700 dark:text-amber-300">
                <Icon className="size-5" />
              </span>
              <div className="min-w-0">
                <p className="font-semibold">{title}</p>
                <p className="text-sm text-muted-foreground">{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onJoin} className="h-12 w-full rounded-full text-base font-semibold">
          {t('Create account')}
        </Button>
      </DialogFooter>
    </>
  );
}

export default AuthDialog;
