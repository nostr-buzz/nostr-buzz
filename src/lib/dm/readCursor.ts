/** Existing installations used an inclusive timestamp without boundary IDs. */
export interface ReadCursors {
  read: Record<string, number>;
  readIds?: Record<string, string[]>;
}

export function covers(until: number, ids: string[] | undefined, at: number, envelope: string) {
  return at < until || (at === until && (!ids || ids.includes(envelope)));
}

export function advanceRead<T extends ReadCursors>(current: T, room: string, until: number, ids?: string[]): T {
  const before = current.read[room] ?? 0;
  if (until < before) return current;
  const previous = current.readIds?.[room];
  if (until === before && (!previous || (ids && ids.every(id => previous.includes(id))))) return current;
  const readIds = { ...current.readIds };
  if (ids) readIds[room] = [...new Set(until === before && previous ? [...previous, ...ids] : ids)].sort();
  else delete readIds[room];
  return { ...current, read: { ...current.read, [room]: until }, readIds };
}
