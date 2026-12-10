/**
 * Reminders: a device asks to be woken at a time, naming only a random id. What the
 * reminder is about stays on the device; this server learns when, and then sends
 * `{ t: 'm', i: id }` so the device's service worker can show its own text.
 */

export const MAX_REMINDERS = 100;
/** A reminder can be set up to this far ahead. */
export const MAX_AHEAD_MS = 400 * 24 * 60 * 60 * 1000;
/** A reminder missed while the server was down still goes out up to this long after its time. */
export const LATE_MS = 24 * 60 * 60 * 1000;

const ID = /^[0-9a-f]{32}$/;

/** Add or move a device's reminder. Throws a RangeError for a bad id, time or a full list. */
export function addReminder(sub, id, at, now = Date.now()) {
  if (typeof id !== 'string' || !ID.test(id)) throw new RangeError('Invalid reminder id');
  if (!Number.isSafeInteger(at) || at < now - 60_000 || at > now + MAX_AHEAD_MS) throw new RangeError('Invalid reminder time');
  const rest = (sub.reminders ?? []).filter((reminder) => reminder.id !== id);
  if (rest.length >= MAX_REMINDERS) throw new RangeError('Too many reminders');
  sub.reminders = [...rest, { id, at }].sort((a, b) => a.at - b.at);
}

/** Forget a reminder. True when the device had it. */
export function cancelReminder(sub, id) {
  if (!sub.reminders?.some((reminder) => reminder.id === id)) return false;
  sub.reminders = sub.reminders.filter((reminder) => reminder.id !== id);
  if (!sub.reminders.length) delete sub.reminders;
  return true;
}

/** Take every reminder due by `now` off its device. Ones far too late are dropped unsent. */
export function takeDue(subs, now = Date.now()) {
  const due = [];
  for (const sub of subs) {
    if (!sub.reminders?.length || sub.reminders[0].at > now) continue;
    const keep = [];
    for (const reminder of sub.reminders) {
      if (reminder.at > now) keep.push(reminder);
      else if (now - reminder.at <= LATE_MS) due.push({ sub, id: reminder.id });
    }
    if (keep.length) sub.reminders = keep;
    else delete sub.reminders;
  }
  return due;
}

export const reminderPayload = (id) => JSON.stringify({ t: 'm', i: id });
