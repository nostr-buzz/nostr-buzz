import net from 'node:net';

/** An IPv4 address, or the /64 an IPv6 address sits in: one customer holds all of a /64. */
export function networkOf(address) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  if (net.isIP(address) !== 6) return address;
  const [head, tail = ''] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = address.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(':') + '::/64';
}

/** Fixed windows by key: `take` counts one use and says whether it is still within `limit`. */
export function openBudget(now = Date.now) {
  const windows = new Map();
  return {
    take(key, limit, windowMs) {
      const at = now();
      const entry = windows.get(key);
      if (!entry || entry.resetAt <= at) {
        windows.set(key, { count: 1, resetAt: at + windowMs });
        return true;
      }
      return ++entry.count <= limit;
    },
    sweep() {
      const at = now();
      for (const [key, entry] of windows) if (entry.resetAt <= at) windows.delete(key);
    },
    get size() { return windows.size; },
  };
}
