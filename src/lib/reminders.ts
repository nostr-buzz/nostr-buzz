import { useSyncExternalStore } from 'react';

import { cancelRemoteReminder, remindRemotely } from '@/lib/push/client';
import { pushGet, pushSet, type Reminder } from '@/lib/push/store';

/**
 * "Remind me" on chat messages and posts. The list lives in the IndexedDB store the service
 * worker shares, so the worker can show a reminder when the push server wakes it; the page
 * keeps a copy in memory for its menus and for reminders due while it is open.
 */

let list: Reminder[] = [];
let loading: Promise<void> | undefined;
const listeners = new Set<() => void>();

const isReminder = (value: unknown): value is Reminder => {
  const item = value as Reminder;
  return typeof item === 'object' && item !== null && typeof item.id === 'string' && /^[0-9a-f]{32}$/.test(item.id)
    && typeof item.owner === 'string' && typeof item.target === 'string' && Number.isFinite(item.at)
    && typeof item.title === 'string' && typeof item.body === 'string' && typeof item.url === 'string';
};

function emit() {
  for (const listener of listeners) listener();
}

/** Read the list again (the worker or another tab may have changed it). */
export function reloadReminders(): Promise<void> {
  loading = pushGet('reminders').then((stored) => {
    list = Array.isArray(stored) ? stored.filter(isReminder).sort((a, b) => a.at - b.at) : [];
    emit();
  });
  return loading;
}

export function subscribeReminders(listener: () => void): () => void {
  listeners.add(listener);
  if (!loading) void reloadReminders();
  return () => {
    listeners.delete(listener);
  };
}

export const listReminders = (): readonly Reminder[] => list;

async function write(next: Reminder[]) {
  list = next.sort((a, b) => a.at - b.at);
  emit();
  await pushSet('reminders', list.length ? list : undefined);
}

/** The account's reminder about this message or post, if one is set. */
export function useReminder(owner: string | undefined, target: string): Reminder | undefined {
  return useSyncExternalStore(subscribeReminders,
    () => owner ? list.find((item) => item.owner === owner && item.target === target) : undefined,
    () => undefined);
}

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * Set (or move) the reminder about `target`. Resolves true when it will come even with the
 * app closed, false when only an open app can show it.
 */
export async function setReminder(input: Omit<Reminder, 'id' | 'remote'>): Promise<boolean> {
  await reloadReminders();
  const old = list.find((item) => item.owner === input.owner && item.target === input.target);
  const reminder: Reminder = { ...input, id: old?.id ?? newId() };
  await write([...list.filter((item) => item.id !== reminder.id), reminder]);
  const remote = await remindRemotely(reminder.id, reminder.at);
  if (!remote && old?.remote) void cancelRemoteReminder(reminder.id);
  if (remote) {
    await reloadReminders();
    if (list.some((item) => item.id === reminder.id)) {
      await write(list.map((item) => item.id === reminder.id ? { ...item, remote: true } : item));
    }
  }
  return remote;
}

export async function cancelReminder(id: string): Promise<void> {
  await reloadReminders();
  const old = list.find((item) => item.id === id);
  if (!old) return;
  await write(list.filter((item) => item.id !== id));
  if (old.remote) void cancelRemoteReminder(id);
}

/** Take a due reminder off the list to show it. Undefined when it is gone already (shown elsewhere). */
export async function takeReminder(id: string): Promise<Reminder | undefined> {
  await reloadReminders();
  const reminder = list.find((item) => item.id === id);
  if (reminder) await write(list.filter((item) => item.id !== id));
  return reminder;
}
