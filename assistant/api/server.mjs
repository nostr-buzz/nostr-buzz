import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { reviewedAnswer } from '../knowledge/reviewed.mjs';
import { configFrom, isEnabled } from './config.mjs';
import { containsCredential, safePrefixLength } from './sensitive.mjs';
import { buildPrompt, streamCompletion } from './provider.mjs';
import { HttpError, usageStore } from './usage.mjs';
import { voiceBackend } from './voice.mjs';

const token = () => randomBytes(32).toString('base64url');
const digest = (value) => createHash('sha256').update(value).digest();
const same = (left, right) => !!left && typeof right === 'string' && timingSafeEqual(digest(left), digest(right));
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
function reply(res, status, json) {
  if (res.destroyed) return;
  res
    .writeHead(status, json === undefined ? {} : { 'Content-Type': 'application/json; charset=utf-8' })
    .end(json === undefined ? undefined : JSON.stringify(json));
}
async function body(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw new HttpError(415, 'Expected JSON.');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 100000) throw new HttpError(413, 'Input too large.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    /* Return a stable error without quoting request contents. */
  }
  throw new HttpError(400, 'Invalid request.');
}

export function createAssistant({ config, retrieve, completion = streamCompletion, voice, clock = Date.now }) {
  if (config.enabled && !retrieve('What is Nostr?', { limit: 1 }).length)
    throw new Error('Initialize the assistant knowledge index before enabling the service.');
  const usage = usageStore(config, clock);
  const rooms = new Map(),
    sessions = new Map();
  const pendingDeletes = new Map();
  const media = voice ?? (config.voiceEnabled && config.enabled ? voiceBackend(config) : undefined);
  let minute = -1,
    rates = new Map();
  function limit(key, maximum) {
    const now = Math.floor(clock() / 60000);
    if (now !== minute) {
      minute = now;
      rates = new Map();
    }
    const used = rates.get(key) ?? 0;
    if (used >= maximum || (!used && rates.size >= 16000))
      throw new HttpError(429, 'Too many requests. Try again later.');
    rates.set(key, used + 1);
  }
  function checkedText(value, maximum = config.maxInput) {
    if (typeof value !== 'string' || !value.trim() || value.length > maximum)
      throw new HttpError(400, 'Message is empty or too long.');
    if (containsCredential(value)) throw new HttpError(422, 'Remove sensitive credentials before sending.');
    return value.trim();
  }
  function prepare(session, text, id, acceptsReviewedReply) {
    if (typeof id !== 'string' || !idPattern.test(id)) throw new HttpError(400, 'Invalid request identifier.');
    if (session.seen.has(id)) throw new HttpError(409, 'This turn was already submitted.');
    limit('turn:' + session.id, config.turnRate);
    if (session.seen.size >= config.maxTurns) throw new HttpError(429, 'Session limit reached.');
    let docs, reviewed;
    try {
      docs = retrieve(text, { limit: config.maxSources }).slice(0, config.maxSources);
      if (acceptsReviewedReply) {
        const candidate = reviewedAnswer(text, docs);
        if (candidate && candidate.text.length <= config.maxOutput * 16) {
          const source = docs.find(doc => doc.id === candidate.source.id && doc.url === candidate.source.url);
          if (!source || containsCredential(candidate.text)) throw new Error('Invalid reviewed source');
          reviewed = candidate.text;
          docs = [source];
        }
      }
      if (
        !docs.length &&
        session.evidence &&
        /\b(that|this|it|those|translate|translation|again|elaborate|summarize)\b|همان|همون|آن را|این را|ترجمه|فارسی|دوباره|أعد|ذلك|اشرحها|ترجم/iu.test(
          text,
        )
      ) {
        docs = session.evidence;
      }
    } catch {
      usage.bump({ retrieval_errors: 1 });
      throw new HttpError(503, 'Knowledge sources are temporarily unavailable.');
    }
    const prompt = buildPrompt(config, docs, session.history, text);
    const settle = reviewed ? undefined : usage.reserve(prompt.inputBound, config.maxOutput);
    session.seen.add(id);
    return {
      id,
      text,
      prompt,
      reviewedReply: reviewed,
      settle,
      started: clock(),
      docs,
      sources: docs.map(({ id, title, url }) => ({ id, title, url })),
    };
  }
  function complete(session, turn, text, input, output) {
    if (containsCredential(text)) throw new HttpError(422, 'Response contained sensitive content.');
    // Missing provider usage is conservatively billed against the reservation.
    turn.settle?.(
      Number.isSafeInteger(input) && input >= 0 ? input : turn.prompt.inputBound,
      Number.isSafeInteger(output) && output >= 0 ? output : config.maxOutput,
    );
    session.history.push({ role: 'user', content: turn.text }, { role: 'assistant', content: text });
    session.evidence = turn.docs;
    while (session.history.reduce((n, m) => n + m.content.length, 0) > config.maxHistory && session.history.length > 0)
      session.history.splice(0, 2);
    usage.bump({ completed: 1, latency_ms: Math.max(0, clock() - turn.started) });
  }
  async function deleteRoom(room) {
    if (!media) return;
    // Room deletion is idempotent; retry transient control-plane failures without retaining transcripts.
    try {
      await media.close(room);
      pendingDeletes.delete(room);
    } catch (err) {
      if (err?.code === 'not_found' || err?.status === 404) pendingDeletes.delete(room);
      else if (!pendingDeletes.has(room)) pendingDeletes.set(room, clock());
    }
  }
  function clearVoice(session, v) {
    if (session.voice !== v) return;
    session.voice = undefined;
    rooms.delete(v.room);
    const elapsed = Math.max(0, Math.min(v.seconds, Math.ceil((clock() - v.started) / 1000)));
    v.settle(0, 0, elapsed);
    v.final?.();
  }
  async function stopVoice(session, grace = false) {
    const v = session.voice;
    if (!v) return;
    v.closing = true;
    // Give the participant-disconnect callback a chance to commit the last audible words.
    if (grace && v.pending)
      await Promise.race([
        new Promise((resolve) => {
          v.final = resolve;
        }),
        delay(1500),
      ]);
    clearVoice(session, v);
    await deleteRoom(v.room);
  }
  function expire(session) {
    sessions.delete(session.id);
    session.active?.abort();
    void stopVoice(session);
    session.history.length = 0;
    session.evidence = undefined;
  }
  function sweep() {
    for (const session of sessions.values()) {
      if (!isEnabled(config) || session.expiresAt <= clock()) expire(session);
      else if (session.voice && session.voice.expiresAt <= clock()) void stopVoice(session);
    }
    for (const [room, attempt] of pendingDeletes) {
      if (clock() - attempt >= 10000) {
        pendingDeletes.set(room, clock());
        void deleteRoom(room);
      }
    }
  }
  const interval = setInterval(sweep, 1000);
  interval.unref();
  async function worker(action, req, res, auth) {
    if (!same(config.worker, auth) || !config.voiceEnabled) throw new HttpError(403, 'Forbidden.');
    const data = await body(req),
      s = rooms.get(data.room),
      v = s?.voice;
    if (!v || !same(v.lease, data.lease) || v.expiresAt <= clock())
      throw new HttpError(410, 'Voice session has ended.');
    if (action === 'end') {
      clearVoice(s, v);
      void deleteRoom(v.room);
      return reply(res, 200, {});
    }
    if (action === 'join' && !v.closing)
      return reply(res, 200, {
        instructions: config.policy,
        history: s.history,
        expiresAt: v.expiresAt,
        languages: config.languages,
        language: v.language,
        participantIdentity: v.participantIdentity,
        agentIdentity: 'nostr-ai-agent',
        maxOutputTokens: config.maxOutput,
      });
    if (action === 'context' && !v.closing) {
      if (v.pending) throw new HttpError(409, 'Previous turn is active.');
      const turn = prepare(s, checkedText(data.text), data.turnId, data.acceptsReviewedReply === true);
      v.pending = turn;
      return reply(res, 200, {
        instructions: config.policy,
        context: turn.prompt.context,
        reviewedReply: turn.reviewedReply,
        sources: turn.sources,
        history: s.history,
        maxOutputTokens: config.maxOutput,
        expiresAt: v.expiresAt,
      });
    }
    if (typeof data.turnId !== 'string' || !v.pending || v.pending.id !== data.turnId) {
      if (action === 'turn' && v.lastCommitted === data.turnId && v.lastCommitted) return reply(res, 200, {});
      throw new HttpError(409, 'No matching active turn.');
    }
    if (action === 'turn') {
      if (checkedText(data.userText) !== v.pending.text)
        throw new HttpError(400, 'Transcript does not match this turn.');
      const text = checkedText(data.assistantText, config.maxOutput * 16);
      if (v.pending.reviewedReply) {
        // Interrupted playout may end early and LiveKit may append an ellipsis.
        const prefix = text.replace(/(?:…|\.{3})$/u, '').trimEnd().replace(/\s+/gu, ' ');
        if (!prefix || !v.pending.reviewedReply.replace(/\s+/gu, ' ').startsWith(prefix))
          throw new HttpError(400, 'Spoken response does not match the reviewed answer.');
      }
      complete(s, v.pending, text, data.inputTokens, data.outputTokens);
      v.lastCommitted = data.turnId;
    } else if (action !== 'cancel') throw new HttpError(404, 'Unknown endpoint.');
    v.pending = undefined;
    v.final?.();
    return reply(res, 200, {});
  }
  async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const path = req.url,
      method = req.method;
    const auth = /^Bearer ([A-Za-z0-9_~+/.=:-]{1,1024})$/u.exec(req.headers.authorization ?? '')?.[1];
    if (method === 'GET' && path === '/healthz') return reply(res, 200, { ok: true, enabled: isEnabled(config) });
    if (method === 'GET' && path === '/internal/assistant/stats') {
      if (!same(config.admin, auth)) throw new HttpError(403, 'Forbidden.');
      const stats = usage.stats();
      return reply(res, 200, {
        ...stats,
        active_sessions: sessions.size,
        active_voice: rooms.size,
        avg_response_ms: stats.completed ? Math.round(stats.latency_ms / stats.completed) : 0,
      });
    }
    const origin = req.headers.origin;
    const configPath = path === '/api/assistant/config';
    if (origin && origin !== config.widget && !(configPath && origin === config.landing))
      throw new HttpError(403, 'Forbidden origin.');
    if (origin && path?.startsWith('/api/assistant/')) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      if (method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', configPath ? 'GET' : 'GET, POST, DELETE');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        return reply(res, 204);
      }
    }
    if (configPath && method === 'GET')
      return reply(res, 200, {
        enabled: isEnabled(config),
        voiceEnabled: isEnabled(config) && config.voiceEnabled,
        name: config.name,
        welcome: config.welcome,
        languages: config.languages,
        privacy: config.privacy,
        maxInputChars: config.maxInput,
      });
    if (!isEnabled(config)) throw new HttpError(503, 'Assistant is disabled.');
    if (path?.startsWith('/internal/assistant/') && method === 'POST')
      return worker(path.slice('/internal/assistant/'.length), req, res, auth);
    if (!path?.startsWith('/api/assistant/')) throw new HttpError(404, 'Unknown endpoint.');
    const ip = config.trustProxy ? req.headers['x-real-ip'] : req.socket.remoteAddress;
    if (typeof ip !== 'string' || !isIP(ip)) throw new HttpError(400, 'Missing client address.');
    limit('ip:' + ip, config.requestRate);
    // Browsers may omit Origin on same-origin GET and DELETE/session beacon alternatives are intentionally unsupported.
    if (method === 'POST' && origin !== config.widget) throw new HttpError(403, 'Forbidden origin.');
    if (path === '/api/assistant/sessions' && method === 'POST') {
      const payload = await body(req);
      if (Object.keys(payload).length) throw new HttpError(400, 'Unexpected session options.');
      limit('new:' + ip, config.maxPerIp);
      sweep();
      if (sessions.size >= config.maxSessions) throw new HttpError(429, 'Assistant is busy.');
      const secret = token(),
        id = digest(secret).toString('hex');
      const expiresAt = clock() + config.duration * 1000;
      sessions.set(id, { id, expiresAt, history: [], seen: new Set() });
      usage.bump({ conversations: 1 });
      return reply(res, 201, { token: secret, expiresAt });
    }
    const s = auth && sessions.get(digest(auth).toString('hex'));
    if (!s || s.expiresAt <= clock()) throw new HttpError(401, 'Session expired.');
    if (path === '/api/assistant/history' && method === 'GET') return reply(res, 200, { messages: s.history });
    if (path === '/api/assistant/sessions' && method === 'DELETE') {
      expire(s);
      return reply(res, 204);
    }
    if (path === '/api/assistant/interrupt' && method === 'POST') {
      await body(req);
      s.active?.abort();
      if (s.voice) await media.interrupt(s.voice.room);
      return reply(res, 204);
    }
    if (path === '/api/assistant/voice' && method === 'DELETE') {
      await stopVoice(s, true);
      return reply(res, 204);
    }
    if (path === '/api/assistant/voice' && method === 'POST') {
      const options = await body(req);
      if (!media) throw new HttpError(503, 'Voice unavailable.');
      if (Object.keys(options).some(key => key !== 'language') ||
          (options.language !== undefined && !config.languages.includes(options.language)))
        throw new HttpError(400, 'Unsupported voice options.');
      if (!sessions.has(s.id) || s.expiresAt <= clock()) throw new HttpError(401, 'Session expired.');
      if (s.active || s.voice) throw new HttpError(409, 'Session is busy.');
      if (rooms.size >= config.maxVoice || pendingDeletes.size >= config.maxVoice * 2)
        throw new HttpError(429, 'Voice is busy.');
      limit('grant:' + s.id, 3);
      const now = clock(),
        seconds = Math.max(1, Math.min(config.voiceDuration, Math.ceil((s.expiresAt - now) / 1000)));
      const v = {
        room: 'nostr-ai-' + randomUUID(),
        lease: token(),
        language: options.language,
        participantIdentity: 'visitor-' + randomUUID(),
        started: now,
        expiresAt: Math.min(s.expiresAt, now + seconds * 1000),
        seconds,
        settle: usage.reserve(0, 0, seconds),
      };
      s.voice = v;
      rooms.set(v.room, s);
      try {
        const grant = await media.create(v);
        if (s.voice !== v || v.closing || res.destroyed) throw new Error('Session closed');
        return reply(res, 201, grant);
      } catch {
        clearVoice(s, v);
        await deleteRoom(v.room);
        usage.bump({ failed: 1 });
        throw new HttpError(503, 'Voice unavailable. You can continue in text.');
      }
    }
    if (path !== '/api/assistant/chat' || method !== 'POST') throw new HttpError(404, 'Unknown endpoint.');
    const data = await body(req),
      text = checkedText(data.text);
    if (Object.keys(data).some((k) => !['text', 'requestId'].includes(k)))
      throw new HttpError(400, 'Unexpected message fields.');
    if (s.active || s.voice) throw new HttpError(409, 'Session is busy.');
    if (!sessions.has(s.id)) throw new HttpError(401, 'Session expired.');
    const turn = prepare(s, text, data.requestId, true);
    const ctrl = new AbortController();
    s.active = ctrl;
    const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(85000)]);
    const onClose = () => ctrl.abort();
    res.once('close', onClose);
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
    const send = async (value) => {
      signal.throwIfAborted();
      if (!res.write(JSON.stringify(value) + '\n')) await once(res, 'drain', { signal });
    };
    try {
      await send({ type: 'sources', sources: turn.sources });
      let pending = '';
      const flush = async (delta, final = false) => {
        pending += delta;
        if (containsCredential(pending)) throw new HttpError(422, 'Response contained sensitive content.');
        const boundary = final ? pending.length : safePrefixLength(pending);
        if (!boundary) return;
        await send({ type: 'delta', text: pending.slice(0, boundary) });
        pending = pending.slice(boundary);
      };
      const result = turn.reviewedReply
        ? { output: turn.reviewedReply }
        : await completion(config, turn.prompt.messages, signal, flush);
      if (turn.reviewedReply) await flush(turn.reviewedReply);
      signal.throwIfAborted();
      complete(s, turn, result.output, result.usage?.prompt_tokens, result.usage?.completion_tokens);
      await flush('', true);
      await send({ type: 'done' });
    } catch {
      usage.bump({ failed: 1 });
      if (!res.destroyed)
        res.write(
          JSON.stringify({
            type: 'error',
            error: ctrl.signal.aborted ? 'Response stopped.' : 'Could not finish the response. Please try again.',
          }) + '\n',
        );
    } finally {
      res.off('close', onClose);
      if (s.active === ctrl) s.active = undefined;
      res.end();
    }
  }
  const requests = new Set();
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000, maxHeaderSize: 8192 }, (req, res) => {
    const task = handler(req, res).catch((err) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      const status = err instanceof HttpError ? err.status : 503;
      if (status === 429) res.setHeader('Retry-After', '60');
      reply(res, status, { error: err instanceof HttpError ? err.message : 'Assistant temporarily unavailable.' });
    });
    requests.add(task);
    task.finally(() => requests.delete(task));
  });
  server.maxConnections = 512;
  return {
    server,
    async close() {
      clearInterval(interval);
      for (const session of sessions.values()) expire(session);
      server.closeAllConnections();
      if (server.listening) await new Promise((resolve) => server.close(resolve));
      await Promise.allSettled(requests);
      usage.close();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = configFrom();
  const { retrieve } = await import('../knowledge/index.mjs');
  const app = createAssistant({ config, retrieve });
  app.server.listen(config.port, config.host);
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => void app.close());
}
