import { endMeeting, type MeetingAuthor, MeetingServiceError } from '@/lib/meetings/api';

/** Rooms this device opened for group calls and has not closed, because an account may only hold a few. */
const KEY = 'nostr-buzz:group-calls';
/** A call this old is over: its room goes, and its message no longer offers to join. */
export const GROUP_CALL_SECONDS = 24 * 3600;
interface Opened { room: string; at: number; by: string }

function opened(): Opened[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(list)) return [];
    return list.filter((item): item is Opened => !!item && typeof item === 'object' &&
      typeof (item as Opened).room === 'string' && typeof (item as Opened).by === 'string' && typeof (item as Opened).at === 'number');
  } catch {
    return [];
  }
}

function keep(list: Opened[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-64)));
  } catch {
    // No storage: the room stays until the service itself drops it.
  }
}

export function rememberGroupRoom(room: string, by: string): void {
  keep([...opened(), { room, by, at: Math.floor(Date.now() / 1000) }]);
}

/** Closes a room for good. Offline, it stays on the list for the next sweep. */
export async function closeGroupRoom(room: string, owner: MeetingAuthor): Promise<void> {
  try {
    await endMeeting(room, owner, AbortSignal.timeout(15_000));
  } catch (reason) {
    if (!(reason instanceof MeetingServiceError && reason.code === 'not_found')) return;
  }
  keep(opened().filter((item) => item.room !== room));
}

/** Closes this account's rooms of calls long over. */
export function sweepGroupRooms(owner: MeetingAuthor): void {
  const now = Math.floor(Date.now() / 1000);
  for (const { room, at, by } of opened()) if (by === owner.pubkey && now - at > GROUP_CALL_SECONDS) void closeGroupRoom(room, owner);
}
