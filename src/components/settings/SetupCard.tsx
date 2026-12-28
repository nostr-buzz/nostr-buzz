import { BellRing, Check, Inbox, Loader2, PhoneCall } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';

import { InstallHelpDialog } from '@/components/InstallHelpDialog';
import { Button } from '@/components/ui/button';
import { usePhoneReady } from '@/hooks/usePhoneReady';
import { type InboxSetup, type PushSetup, useInboxSetup, usePushSetup } from '@/hooks/useSetupStatus';
import { useToast } from '@/hooks/useToast';
import { openPhoneSettings } from '@/lib/calls/phoneReady';
import { t, tf } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type Tone = 'on' | 'attention' | 'quiet';

const INBOX_TEXT: Record<InboxSetup, () => string> = {
  checking: () => t('Checking…'),
  on: () => t('On. People can message you.'),
  off: () => t('Off. People can\'t message you yet.'),
  unknown: () => t('Couldn\'t check. Your relays didn\'t answer.'),
};

const PUSH_TEXT: Record<PushSetup, () => string> = {
  on: () => t('On. Alerts even when the app is closed.'),
  local: () => t('Alerts only while the app is open.'),
  connecting: () => t('Connecting…'),
  off: () => t('Off. You may miss messages.'),
  install: () => t('Add the app to your Home Screen first.'),
  unsupported: () => t('Not supported in this browser.'),
  denied: () => t('Blocked. Allow notifications in your browser settings.'),
  blocked: () => t('Allow notifications for this app in your device settings.'),
  error: () => t('Couldn\'t reach the server. Retrying.'),
};

const inboxTone = (state: InboxSetup): Tone => state === 'on' ? 'on' : state === 'checking' ? 'quiet' : 'attention';
const pushTone = (state: PushSetup): Tone =>
  state === 'on' || state === 'local' ? 'on' : state === 'connecting' || state === 'unsupported' ? 'quiet' : 'attention';

/**
 * The two things that decide whether messages reach this account, at the top of Settings:
 * a published inbox, so people can write, and push, so this device hears about it with the
 * app closed. Each shows where it stands and turns on with one tap.
 */
export function SetupCard() {
  const { toast } = useToast();
  const inbox = useInboxSetup();
  const push = usePushSetup();
  const { state: phone, ready: phoneReady } = usePhoneReady();
  const [installHelp, setInstallHelp] = useState(false);
  const titleId = useId();

  const inboxDone = inbox.state === 'on';
  const pushDone = push.state === 'on' || push.state === 'local';
  const total = phone ? 3 : 2;
  const done = Number(inboxDone) + Number(pushDone) + Number(!!phone && phoneReady);
  const attention = inboxTone(inbox.state) === 'attention' || pushTone(push.state) === 'attention';

  const enableInbox = () => inbox.enable({
    onSuccess: () => toast({ title: t('Inbox is on 🐝') }),
    onError: (error) => toast({ title: t('Could not publish inbox'), description: error.message, variant: 'destructive' }),
  });
  const enablePush = async () => {
    const permission = await push.enable();
    if (permission === 'granted') toast({ title: t('Notifications are on 🐝') });
    else if (permission === 'denied') toast({ title: t('Notifications are blocked'), description: t('Allow them in your browser settings.'), variant: 'destructive' });
  };

  const inboxAction = inbox.state === 'on' ? <OnBadge />
    : inbox.state === 'checking' ? <Busy />
    : inbox.state === 'unknown' ? <Button variant="ghost" size="sm" className="rounded-full" onClick={inbox.retry}>{t('Try again')}</Button>
    : <Button size="sm" className="min-w-24 rounded-full px-4" onClick={enableInbox} disabled={inbox.enabling}>
        {inbox.enabling && <Loader2 className="motion-safe:animate-spin" />}{t('Turn on')}
      </Button>;

  const pushAction = push.state === 'on' || push.state === 'local' ? <OnBadge />
    : push.state === 'connecting' ? <Busy />
    : push.state === 'off' ? <Button size="sm" className="min-w-24 rounded-full px-4" onClick={() => void enablePush()} disabled={push.asking}>
        {push.asking && <Loader2 className="motion-safe:animate-spin" />}{t('Turn on')}
      </Button>
    : push.state === 'install' ? <Button variant="outline" size="sm" className="rounded-full" onClick={() => setInstallHelp(true)}>{t('Show me')}</Button>
    : null;

  return (
    <section id="setup" aria-labelledby={titleId}
      className={cn('scroll-mt-20 overflow-hidden rounded-2xl border bg-card shadow-sm', attention && 'border-amber-300/80 dark:border-amber-400/30')}>
      <div className="flex items-center gap-3 px-4 pt-4 pb-3">
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="font-display text-lg leading-tight font-bold">{t('Stay reachable')}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{done === total ? t('All set.') : t('Turn these on to get every message.')}</p>
        </div>
        <div role="img" aria-label={tf('{done} of {total} on', { done, total })} className="flex shrink-0 gap-1">
          {[0, 1, 2].slice(0, total).map((step) => (
            <span key={step} className={cn('h-1.5 w-5 rounded-full motion-safe:transition-colors', step < done ? 'bg-emerald-500' : 'bg-muted-foreground/25')} />
          ))}
        </div>
      </div>
      <ul className="border-t">
        <SetupRow icon={<Inbox className="size-5" />} tone={inboxTone(inbox.state)} label={t('Message inbox')}
          status={INBOX_TEXT[inbox.state]()} action={inboxAction} />
        <SetupRow icon={<BellRing className="size-5" />} tone={pushTone(push.state)} label={t('Push notifications')}
          status={PUSH_TEXT[push.state]()} action={pushAction} />
        <CallsRow />
      </ul>
      <InstallHelpDialog open={installHelp} onOpenChange={setInstallHelp} />
    </section>
  );
}

/** In the Android app: everything the phone must allow so calls ring and connect. */
function CallsRow() {
  const { state, ready, asking, prepare } = usePhoneReady();
  if (!state) return null;
  const status = !ready ? t('Some calls may not ring.') : state.strict ? t('Also turn on Autostart for nostr.buzz.') : t('On. Rings like a phone call.');
  return (
    <SetupRow icon={<PhoneCall className="size-5" />} tone={ready ? 'on' : 'attention'} label={t('Calls')} status={status}
      action={!ready ? <Button size="sm" className="min-w-24 rounded-full px-4" onClick={() => void prepare()} disabled={asking}>{t('Turn on')}</Button>
        : state.strict ? <Button variant="outline" size="sm" className="rounded-full" onClick={() => void openPhoneSettings()}>{t('Open')}</Button>
          : <OnBadge />} />
  );
}

function SetupRow({ icon, tone, label, status, action }: { icon: ReactNode; tone: Tone; label: string; status: string; action: ReactNode }) {
  return (
    <li className="flex min-h-16 items-center gap-3 border-b px-4 py-3 last:border-b-0">
      <span aria-hidden="true" className={cn('grid size-10 shrink-0 place-items-center rounded-xl motion-safe:transition-colors',
        tone === 'on' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
          : tone === 'attention' ? 'bg-amber-400/20 text-amber-800 dark:text-amber-300'
            : 'bg-muted text-muted-foreground')}>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{label}</p>
        <p aria-live="polite" className="text-sm text-muted-foreground">{status}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </li>
  );
}

function OnBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
      <Check aria-hidden="true" className="size-3.5" />{t('On')}
    </span>
  );
}

function Busy() {
  return <Loader2 aria-label={t('Loading')} className="size-5 text-muted-foreground motion-safe:animate-spin" />;
}
