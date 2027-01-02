import { CalendarClock, CalendarPlus, ChevronRight, Clock3, Repeat as RepeatIcon, Trash2 } from 'lucide-react';
import { useId, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Label } from '@/components/ui/label';
import { useNow } from '@/hooks/useLiveLocation';
import { locale, t, tf } from '@/lib/i18n';
import { meetingPath } from '@/lib/meetings/api';
import { formatStart, meetingCalendar, reminderOptions, type MeetingSchedule, type ReminderMinutes } from '@/lib/meetings/calendar';
import { listLocalPlans, planPath, removeLocalPlan, subscribeLocalPlans } from '@/lib/meetings/localSchedule';
import { currentStart, repeatOptions, type Repeat } from '@/lib/meetings/repeat';

const repeatLabels: Record<Repeat, string> = { daily: t('Every day'), weekly: t('Every week'), monthly: t('Every month') };

export function RepeatChoice({ value, onChange, disabled }: {
  value: Repeat | null; onChange: (value: Repeat | null) => void; disabled?: boolean;
}) {
  const id = useId();
  return <div className="space-y-2">
    <Label htmlFor={id}>{t('Repeat')}</Label>
    <Combobox id={id} value={value ?? ''} disabled={disabled}
      onValueChange={next => onChange(repeatOptions.find(option => option === next) ?? null)}
      options={[{ value: '', label: t('Does not repeat') }, ...repeatOptions.map(option => ({ value: option, label: repeatLabels[option] }))]} />
  </div>;
}

export function CalendarReminder({ value, onChange, disabled }: {
  value: ReminderMinutes; onChange: (value: ReminderMinutes) => void; disabled?: boolean;
}) {
  const id = useId();
  return <div className="space-y-2">
    <Label htmlFor={id}>{t('Calendar reminder')}</Label>
    <Combobox id={id} value={value === null ? '' : String(value)} disabled={disabled}
      onValueChange={next => onChange(reminderOptions.find(m => String(m) === next) ?? null)}
      options={[
        { value: '', label: t('No reminder') },
        ...reminderOptions.map(m => {
          const unit = m === 1440 ? 'day' : m === 60 ? 'hour' : 'minute';
          const duration = new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'long' }).format(unit === 'minute' ? m : 1);
          return { value: String(m), label: tf('{duration} before', { duration }) };
        }),
      ]} />
  </div>;
}

export function MeetingTime({ startsAt }: { startsAt: number }) {
  return <time dateTime={new Date(startsAt * 1000).toISOString()}>{formatStart(startsAt, locale())}</time>;
}

export function MeetingCalendar({ title, slug, schedule, link }: { title: string; slug: string; schedule: MeetingSchedule; link?: string }) {
  const [reminder, setReminder] = useState(schedule.reminderMinutes);
  const now = useNow(!!schedule.repeat);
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
    <div className="space-y-1">
      <p className="flex items-center gap-2 font-medium"><CalendarClock className="size-5 shrink-0" aria-hidden="true" />
        <MeetingTime startsAt={currentStart(schedule, now).startsAt} /></p>
      {schedule.repeat && <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <RepeatIcon className="mx-0.5 size-4 shrink-0" aria-hidden="true" />{repeatLabels[schedule.repeat.every]}</p>}
    </div>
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
  const now = useNow(!!plans?.some(plan => plan.schedule.repeat));
  const rows = plans?.map(plan => {
    const start = new Date(currentStart(plan.schedule, now).startsAt * 1000);
    return {
      plan, start,
      day: start.toLocaleDateString(locale(), { dateStyle: 'full' }),
      time: start.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }),
    };
  }).sort((a, b) => a.start.getTime() - b.start.getTime());

  return <section className="min-w-0 rounded-3xl border bg-card p-4 text-card-foreground sm:p-6" aria-label={t('Your scheduled meetings')} aria-describedby={storageHint}>
    <header className="flex items-center gap-3">
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-300" aria-hidden="true"><CalendarClock className="size-5" /></span>
      <div className="min-w-0">
        <h2 ref={heading} tabIndex={-1} className="text-pretty font-display text-lg leading-tight font-semibold sm:text-xl">{t('Your scheduled meetings')}</h2>
        <p id={storageHint} className="mt-1 text-sm text-muted-foreground">{t('Saved on this device.')}</p>
      </div>
    </header>
    {removeFailed && <p role="alert" className="mt-4 text-sm text-destructive">{t('Could not remove')}</p>}
    {!rows ? <p role="alert" className="mt-4 text-sm text-destructive">{t('Could not read meetings saved on this device.')}</p>
    : rows.length ? <ul className="mt-4">
      {rows.map(({ plan, start, day, time }, index) => <li key={plan.slug}>
        {day !== rows[index - 1]?.day && <h3 className="border-t pt-4 pb-1 text-sm font-semibold">{day}</h3>}
        <div className="flex min-w-0 items-center gap-1 py-1">
          <Link className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl py-2 ps-2 pe-1 text-start hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            to={planPath(plan)}>
            <div className="min-w-0 flex-1">
              <p className="font-semibold wrap-anywhere" dir="auto">{plan.title}</p>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm tabular-nums text-muted-foreground">
                <Clock3 aria-hidden="true" className="size-3.5 shrink-0" />
                <time dateTime={start.toISOString()}>{time}</time>
                {plan.schedule.repeat && <span className="flex min-w-0 items-center gap-1.5 ps-1.5">
                  <RepeatIcon aria-hidden="true" className="size-3.5 shrink-0" />{repeatLabels[plan.schedule.repeat.every]}
                </span>}
              </p>
            </div>
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </Link>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 rounded-full text-muted-foreground hover:text-destructive" id={`remove-${plan.slug}`}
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
        </div>
      </li>)}
    </ul> : <p className="mt-4 rounded-2xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">{t('No scheduled meetings.')}</p>}
  </section>;
}
