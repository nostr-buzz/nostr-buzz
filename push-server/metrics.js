/**
 * How fast the app is on real devices, from people who chose to share it. Only counters are kept:
 * how many times each measurement fell in each range, per day, app version and kind of device.
 * No account, address or time of day is stored, so nothing here leads back to a person.
 */
const RANGES = {
  /** Milliseconds, except `shift`, which is in thousandths. */
  first: [500, 1000, 1500, 2000, 2500, 3000, 4000, 6000, 10000],
  largest: [500, 1000, 1500, 2000, 2500, 3000, 4000, 6000, 10000],
  tap: [50, 100, 150, 200, 300, 500, 800, 1500],
  shift: [10, 50, 100, 250, 500],
};
const RELEASE = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
/** An error's type and the place in the app's own public code: nothing a person wrote. */
const FAULT = /^[A-Z][A-Za-z]{2,40}(?: \/assets\/[\w.-]{1,80}\.js:\d{1,7}:\d{1,7})?$/;
const MAX_FAULTS_A_DAY = 300;
const KEEP_DAYS = 90;

export function openMetrics(db, now = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS metrics (
    day TEXT NOT NULL, release TEXT NOT NULL, device TEXT NOT NULL, name TEXT NOT NULL,
    bucket INTEGER NOT NULL, n INTEGER NOT NULL,
    PRIMARY KEY(day,release,device,name,bucket)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS faults (
    day TEXT NOT NULL, release TEXT NOT NULL, fault TEXT NOT NULL, n INTEGER NOT NULL,
    PRIMARY KEY(day,release,fault)
  ) WITHOUT ROWID;`);
  const add = db.prepare(`INSERT INTO metrics(day,release,device,name,bucket,n) VALUES(?,?,?,?,?,1)
    ON CONFLICT(day,release,device,name,bucket) DO UPDATE SET n=n+1`);
  const faultsToday = db.prepare('SELECT count(*) AS n FROM faults WHERE day=?');
  const addFault = db.prepare(`INSERT INTO faults(day,release,fault,n) VALUES(?,?,?,1)
    ON CONFLICT(day,release,fault) DO UPDATE SET n=n+1`);
  const rows = db.prepare('SELECT device,name,bucket,sum(n) AS n FROM metrics WHERE day>=? GROUP BY device,name,bucket ORDER BY bucket');
  const top = db.prepare('SELECT release,fault,sum(n) AS n FROM faults WHERE day>=? GROUP BY release,fault ORDER BY n DESC LIMIT 50');
  const old = [db.prepare('DELETE FROM metrics WHERE day<?'), db.prepare('DELETE FROM faults WHERE day<?')];
  const dayOf = (at) => new Date(at).toISOString().slice(0, 10);

  return {
    record(report) {
      const release = report?.release;
      if (typeof release !== 'string' || !RELEASE.test(release)) return false;
      const device = report.device === 'phone' ? 'phone' : 'desktop';
      const day = dayOf(now());
      for (const [name, ranges] of Object.entries(RANGES)) {
        const value = report.values?.[name];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
        const bucket = ranges.findIndex(limit => value <= limit);
        add.run(day, release, device, name, bucket < 0 ? ranges.length : bucket);
      }
      for (const fault of Array.isArray(report.faults) ? report.faults.slice(0, 5) : []) {
        if (typeof fault === 'string' && FAULT.test(fault) && faultsToday.get(day).n < MAX_FAULTS_A_DAY) addFault.run(day, release, fault);
      }
      return true;
    },
    /** For each measurement: how many, and the limit that half, and three quarters, of them stay within. */
    summary(days = 7) {
      const since = dayOf(now() - (days - 1) * 86_400_000);
      const grouped = {};
      for (const { device, name, bucket, n } of rows.all(since)) ((grouped[device] ??= {})[name] ??= []).push([bucket, n]);
      const speed = {};
      for (const [device, names] of Object.entries(grouped)) {
        speed[device] = {};
        for (const [name, buckets] of Object.entries(names)) {
          const count = buckets.reduce((sum, [, n]) => sum + n, 0);
          const within = (share) => {
            let left = count * share;
            for (const [bucket, n] of buckets) if ((left -= n) <= 0) return RANGES[name]?.[bucket] ?? null;
            return null;
          };
          speed[device][name] = { count, half: within(0.5), most: within(0.75) };
        }
      }
      return { days, speed, faults: top.all(since) };
    },
    clean() {
      const before = dayOf(now() - KEEP_DAYS * 86_400_000);
      for (const statement of old) statement.run(before);
    },
  };
}
