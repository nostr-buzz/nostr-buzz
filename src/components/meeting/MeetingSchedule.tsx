import { CalendarClock, CalendarPlus, Trash2 } from 'lucide-react';
import { useId, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { locale, t, tf } from '@/lib/i18n';
import { meetingPath } from '@/lib/meetings/api';
import { formatStart, meetingCalendar, reminderOptions, type MeetingSchedule, type ReminderMinutes } from '@/lib/meetings/calendar';
import { listLocalPlans, planPath, removeLocalPlan, subscribeLocalPlans } from '@/lib/meetings/localSchedule';

export function CalendarReminder({ value, onChange, disabled }: {
  value: ReminderMinutes; onChange: (value: ReminderMinutes) => void; disabled?: boolean;
}) {
  const id = useId();
  return <div className="space-y-2">
    <Label htmlFor={id}>{t('Calendar reminder')}</Label>
    <select id={id} value={value ?? ''} disabled={disabled}
      onChange={event => onChange(reminderOptions.find(m => String(m) === event.target.value) ?? null)}
      className="h-11 w-full rounded-md border border-input bg-background px-3 focus-visible:ring-2 focus-visible:ring-ring">
      <option value="">{t('No reminder')}</option>
      {reminderOptions.map(m => {
        const unit = m === 1440 ? 'day' : m === 60 ? 'hour' : 'minute';
        const duration = new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'long' }).format(unit === 'minute' ? m : 1);
        return <option key={m} value={m}>{tf('{duration} before', { duration })}</option>;
      })}
    </select>
  </div>;
}

export function MeetingTime({ startsAt }: { startsAt: number }) {
  return <time dateTime={new Date(startsAt * 1000).toISOString()}>{formatStart(startsAt, locale())}</time>;
}

export function MeetingCalendar({ title, slug, schedule, link }: { title: string; slug: string; schedule: MeetingSchedule; link?: string }) {
  const [reminder, setReminder] = useState(schedule.reminderMinutes);
  const download = () => {
    const invite = new URL(link ?? meetingPath(slug), location.origin);
    const data = meetingCalendar(title, invite, { ...schedule, reminderMinutes: reminder });
    const href = URL.createObjectURL(new Blob([data], { type: 'text/calendar;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = slug + '.ics';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
  };
  return <div className="space-y-4">
    <p className="flex items-center gap-2 font-medium"><CalendarClock className="size-5 shrink-0" aria-hidden="true" />
      <MeetingTime startsAt={schedule.startsAt} /></p>
    <div className="flex flex-wrap items-end gap-3">
      <CalendarReminder value={reminder} onChange={setReminder} />
      <Button type="button" variant="outline" className="h-11" onClick={download}><CalendarPlus />{t('Download calendar file')}</Button>
    </div>
    <p className="text-sm text-muted-foreground">{t('Open the file in your calendar to use its reminder.')}</p>
  </div>;
}

export function HostSchedules({ owner }: { owner: string }) {
  const plans = useSyncExternalStore(subscribeLocalPlans, () => {
    try { return listLocalPlans(owner); } catch { return null; }
  });
  const [removeFailed, setRemoveFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const storageHint = useId();
  return <section className="mt-6 space-y-3" aria-label={t('Your scheduled meetings')} aria-describedby={storageHint}>
    <header>
      <h3 ref={heading} tabIndex={-1} className="font-display text-xl font-bold">{t('Your scheduled meetings')}</h3>
      <p id={storageHint} className="mt-1 text-sm text-muted-foreground">{t('Saved on this device.')}</p>
    </header>
    {removeFailed && <p role="alert" className="text-sm text-destructive">{t('Could not remove')}</p>}
    {plans === null ? <p role="alert" className="text-sm text-destructive">{t('Could not read meetings saved on this device.')}</p>
    : plans.length ? <ul className="divide-y rounded-xl border bg-card">
      {plans.map(plan => <li key={plan.slug} className="flex items-center gap-2 pe-2">
        <Link className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-xl p-4 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          to={planPath(plan)}>
          <div className="min-w-0"><p className="font-medium wrap-anywhere" dir="auto">{plan.title}</p>
            <p className="text-sm text-muted-foreground"><MeetingTime startsAt={plan.schedule.startsAt} /></p></div>
          <span className="shrink-0 text-sm font-medium">{t('Open')}</span>
        </Link>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0" id={`remove-${plan.slug}`}
              aria-label={tf('Remove {name} from this device', { name: plan.title })}><Trash2 aria-hidden="true" /></Button>
          </AlertDialogTrigger>
          <AlertDialogContent onCloseAutoFocus={event => {
            if (!document.getElementById(`remove-${plan.slug}`)) {
              event.preventDefault();
              heading.current?.focus();
            }
          }}>
            <AlertDialogHeader>
              <AlertDialogTitle>{tf('Remove {name} from this device', { name: plan.title })}</AlertDialogTitle>
              <AlertDialogDescription>{t('Removing this plan from your list leaves any active meeting running.')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => {
                try {
                  removeLocalPlan(owner, plan.slug);
                  setRemoveFailed(false);
                } catch {
                  setRemoveFailed(true);
                }
              }}>{t('Remove')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </li>)}
    </ul> : <p className="rounded-xl border border-dashed p-4 text-muted-foreground">{t('No scheduled meetings.')}</p>}
  </section>;
}
