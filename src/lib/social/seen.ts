/** Posts that were on screen in the last days, on this device only, so Today shows new ones. */
const KEY = 'nostr-buzz:seen-posts';
const MAX = 1500;

let seen: Set<string> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function load(): Set<string> {
  if (seen) return seen;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    seen = new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    seen = new Set();
  }
  return seen;
}

/** Ids are cut to 16 characters: plenty to tell posts apart, and a quarter of the room. */
const short = (id: string) => id.slice(0, 16);

export function markSeen(id: string): void {
  const posts = load();
  if (posts.has(short(id))) return;
  posts.add(short(id));
  timer ??= setTimeout(() => {
    timer = undefined;
    try {
      localStorage.setItem(KEY, JSON.stringify([...posts].slice(-MAX)));
    } catch {
      // Kept for this visit only.
    }
  }, 2000);
}

export function wasSeen(id: string): boolean {
  return load().has(short(id));
}
