import { cn } from '@/lib/utils';

/**
 * A focus ring is drawn just outside its control, and a scrolling box cuts off whatever lies outside it,
 * so a full-width field in a modal's body showed half a ring. The element that scrolls gets 4px of room
 * on each side, and grows by as much with a negative margin (into the modal's own padding), so nothing
 * in it moves. A body that sets its own padding or margin on a side keeps exactly what it asked for there.
 */
export function focusRoom(className?: string) {
  const names = className?.split(/\s+/).map(name => name.slice(name.lastIndexOf(':') + 1)) ?? [];
  const own = (pattern: RegExp) => names.some(name => pattern.test(name));
  const sides = !own(/^-?(p|px|ps|pe|pl|pr|m|mx|ms|me|ml|mr)-/);
  const ends = !own(/^-?(p|py|pt|pb|m|my|mt|mb)-/);
  return cn(sides && '-mx-1 px-1', ends && '-my-1 py-1');
}
