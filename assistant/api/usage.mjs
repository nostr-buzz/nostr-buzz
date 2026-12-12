import { DatabaseSync } from 'node:sqlite';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const columns = [
  'conversations',
  'input_tokens',
  'output_tokens',
  'voice_seconds',
  'estimated_micro_usd',
  'completed',
  'latency_ms',
  'failed',
  'retrieval_errors',
];
export function usageStore(config, clock = Date.now) {
  const db = new DatabaseSync(config.db);
  db.exec(`PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS assistant_usage (
      day TEXT PRIMARY KEY, ${columns.map((key) => key + ' INTEGER NOT NULL DEFAULT 0').join(', ')}
    ) WITHOUT ROWID;`);
  const row = db.prepare('SELECT * FROM assistant_usage WHERE day=?');
  const current = () => new Date(clock()).toISOString().slice(0, 10);
  let lastDay;
  function day() {
    const value = current();
    if (value !== lastDay) {
      db.prepare('INSERT OR IGNORE INTO assistant_usage(day) VALUES(?)').run(value);
      db.prepare('DELETE FROM assistant_usage WHERE day < ?').run(
        new Date(clock() - (config.retention - 1) * 86400000).toISOString().slice(0, 10),
      );
      lastDay = value;
    }
    return value;
  }
  const add = db.prepare(
    'UPDATE assistant_usage SET ' + columns.map((c) => c + '=' + c + '+?').join(',') + ' WHERE day=?',
  );
  function bump(values, d = day()) {
    add.run(...columns.map((k) => values[k] ?? 0), d);
  }
  function estimate(input, output, seconds) {
    return Math.ceil(
      (input * config.inputPrice + output * config.outputPrice) / 1000000 + (seconds * config.voicePrice) / 60,
    );
  }
  // Reserve the maximum upfront. On process failure the reservation remains charged for the day.
  function reserve(input, output, seconds = 0) {
    const d = day();
    const previous = row.get(d);
    const cost = estimate(input, output, seconds);
    if (
      previous.input_tokens + previous.output_tokens + input + output > config.dailyTokens ||
      previous.voice_seconds + seconds > config.dailyVoice ||
      previous.estimated_micro_usd + cost > config.dailyCost
    ) {
      throw new HttpError(429, 'Daily assistant usage limit reached.');
    }
    bump({ input_tokens: input, output_tokens: output, voice_seconds: seconds, estimated_micro_usd: cost }, d);
    let settled = false;
    return (usedInput, usedOutput, usedSeconds = 0) => {
      if (settled) return;
      settled = true;
      bump(
        {
          input_tokens: usedInput - input,
          output_tokens: usedOutput - output,
          voice_seconds: usedSeconds - seconds,
          estimated_micro_usd: estimate(usedInput, usedOutput, usedSeconds) - cost,
        },
        d,
      );
    };
  }
  return {
    reserve,
    bump,
    stats() {
      day();
      return db
        .prepare(
          'SELECT ' + columns.map((k) => 'COALESCE(SUM(' + k + '),0) AS ' + k).join(',') + ' FROM assistant_usage',
        )
        .get();
    },
    close() {
      db.close();
    },
  };
}
