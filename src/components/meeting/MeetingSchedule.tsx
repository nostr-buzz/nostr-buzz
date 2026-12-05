import { useQuery } from '@tanstack/react-query';
import { CalendarClock, CalendarPlus } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { locale, t, tf } from '@/lib/i18n';
import { listScheduledMeetings, meetingError, meetingPath, type MeetingAuthor } from '@/lib/meetings/api';
import { formatStart, meetingCalendar, reminderOptions, type MeetingSchedule, type ReminderMinutes } from '@/lib/meetings/calendar';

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

export function MeetingCalendar({ title, slug, schedule }: { title: string; slug: string; schedule: MeetingSchedule }) {
  const [reminder, setReminder] = useState(schedule.reminderMinutes);
  const download = () => {
    const link = new URL(meetingPath(slug), location.origin);
    const data = meetingCalendar(title, link, { ...schedule, reminderMinutes: reminder });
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

export function HostSchedules({ user }: { user: MeetingAuthor }) {
  // Signing may open the user's external signer. Only request the list on an explicit click.
  const rooms = useQuery({
    queryKey: ['host-scheduled-meetings', user.pubkey],
    queryFn: ({ signal }) => listScheduledMeetings(user, signal),
    enabled: false, gcTime: 0, retry: false,
  });
  return <section className="mt-6 space-y-3" aria-label={t('Your scheduled meetings')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-display text-xl font-bold">{t('Your scheduled meetings')}</h3>
      <Button type="button" variant="outline" disabled={rooms.isFetching} onClick={() => void rooms.refetch()}>
        {rooms.isFetched ? t('Refresh') : t('Show meetings')}
      </Button>
    </div>
    {rooms.isFetching && <Skeleton role="status" aria-label={t('Loading meetings')} className="h-16 rounded-xl" />}
    {rooms.isError && <p role="alert" className="text-sm text-destructive">{meetingError(rooms.error)}</p>}
    {rooms.data && (rooms.data.length ? <ul className="divide-y rounded-xl border bg-card">
      {rooms.data.map(room => <li key={room.slug}>
        <Link className="flex items-center justify-between gap-3 rounded-xl p-4 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          to={meetingPath(room.slug)}>
          <div className="min-w-0"><p className="font-medium wrap-anywhere" dir="auto">{room.title}</p>
            <p className="text-sm text-muted-foreground"><MeetingTime startsAt={room.schedule.startsAt} /></p></div>
          <span className="shrink-0 text-sm font-medium">{t('Join')}</span>
        </Link>
      </li>)}
    </ul> : <p className="rounded-xl border border-dashed p-4 text-muted-foreground">{t('No scheduled meetings.')}</p>)}
  </section>;
}
