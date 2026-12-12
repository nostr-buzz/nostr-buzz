import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { knowledgePath } from './index.mjs';

const groups = ['nips', 'protocol', 'product', 'blossom', 'sites'];
const nips = ['01', '04', '05', '07', '17', '19', '42', '44', '46', '57', '65', '98'];
// Keep core roles and event kinds visible in short excerpts used by small multilingual models.
const introductions = {
  '01': 'A relay is a server. Clients send signed events to it over WebSocket. The relay applies its own acceptance and storage policies and delivers events matching subscriptions. رله یک سرور است که رویدادهای امضاشده را از برنامه‌ها دریافت می‌کند، طبق سیاست خود می‌پذیرد یا رد می‌کند و رویدادهای مطابق فیلتر را به مشترکان می‌فرستد.',
  '57': 'Kind 9734 requests a Lightning invoice. In kind 9735 the recipient’s Lightning service reports that the invoice was paid. نوع ۹۷۳۴ درخواست فاکتور لایتنینگ است. نوع ۹۷۳۵ رسیدی است که سرویس گیرنده پس از پرداخت فاکتور صادر می‌کند. الحدث 9734 يطلب فاتورة لايتنينغ. الحدث 9735 إيصال تصدره خدمة المستلم بعد سداد الفاتورة. الإيصال يخص هذه الدفعة ولا يعرض رصيد المحفظة.',
};
const origin = 'https://github.com/';
const raw = 'https://raw.githubusercontent.com/';
const digest = text => createHash('sha256').update(text).digest('hex');
const headers = { 'User-Agent': 'NostrBuzzAssistant-Knowledge/1.0', Accept: 'application/json,text/plain,text/html' };
const hash = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);

async function read(url) {
  const res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('Source returned ' + res.status + ' for ' + new URL(url).pathname);
  let size = 0;
  const pieces = [];
  for await (const piece of res.body) {
    size += piece.length;
    if (size > 1_500_000) throw new Error('Source too large');
    pieces.push(piece);
  }
  return Buffer.concat(pieces).toString('utf8');
}

async function repository(repo, ref, fetchText) {
  const api = 'https://api.github.com/repos/' + repo;
  const commit = JSON.parse(await fetchText(api + '/commits/' + ref));
  if (!hash(commit.sha) || !hash(commit.commit?.tree?.sha)) throw new Error('Invalid source revision');
  const tree = JSON.parse(await fetchText(api + '/git/trees/' + commit.commit.tree.sha));
  const paths = new Map(tree.tree.filter(x => x.type === 'blob' && hash(x.sha)).map(x => [x.path, x.sha]));
  return { repo, sha: commit.sha, paths, get: path => fetchText(raw + repo + '/' + commit.sha + '/' + path) };
}

function passages(markdown, prefix) {
  const cleaned = markdown.replace(/<!--[\s\S]*?-->/gu, '').replace(/![[^\]]*\]\([^)]+\)/gu, '')
    .replace(/<[^>\n]{1,350}>/gu, '').replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1');
  const blocks = cleaned.split(/\n\s*\n/u).map(s => s.trim()).filter(Boolean);
  const chunks = [];
  let current = '';
  for (const block of blocks) {
    if (current && current.length + block.length > 1250) { chunks.push(current); current = ''; }
    if (block.length > 1600) {
      for (let i = 0; i < block.length; i += 1500) chunks.push(block.slice(i, i + 1500));
    } else current += (current ? '\n\n' : '') + block;
  }
  if (current) chunks.push(current);
  if (!chunks.length) throw new Error('Empty source');
  return chunks.map(s => prefix ? prefix + '\n' + s : s);
}

export function openIndex(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL,
      revision TEXT NOT NULL, version TEXT NOT NULL, updatedAt TEXT NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS chunks USING fts5(document UNINDEXED, title, body, tokenize='unicode61');`);
  return db;
}

export async function refresh(db, { enabled = groups, fetchText = read } = {}) {
  if (!enabled.length || enabled.some(g => !groups.includes(g))) throw new Error('Unknown or empty ASSISTANT_KB_SOURCES');
  const generation = db.prepare('PRAGMA data_version').get().data_version;
  const previous = new Map(db.prepare('SELECT id, version FROM documents').all().map(row => [row.id, row.version]));
  const active = new Set();
  const changed = [];
  const date = new Date().toISOString();
  async function document(id, title, url, revision, version, load, prefix = '') {
    active.add(id);
    if (previous.get(id) === version) return;
    changed.push({ id, title, url, revision, version, chunks: passages(await load(), prefix) });
  }
  async function file(r, id, title, path, prefix = '') {
    const blob = r.paths.get(path);
    if (!blob) throw new Error('Missing approved source ' + path);
    await document(id, title, origin + r.repo + '/blob/' + r.sha + '/' + path, r.sha,
      blob + (prefix ? ':' + digest(prefix).slice(0, 16) : ''), () => r.get(path), prefix);
  }
  if (enabled.includes('nips')) {
    const r = await repository('nostr-protocol/nips', 'master', fetchText);
    const index = await r.get('README.md');
    await document('nips-index', 'Nostr Implementation Possibilities — NIP index and status',
      origin + r.repo + '/blob/' + r.sha + '/README.md', r.sha, r.paths.get('README.md'), async () => index);
    for (const number of nips) {
      const entry = index.split('\n').find(l => l.startsWith('- ') && l.includes('NIP-' + number + ':'));
      if (!entry) throw new Error('Missing official index entry for NIP-' + number);
      const title = entry.match(/\[([^\]]+)\]/u)?.[1] || 'NIP-' + number;
      const status = entry.replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1').replace(/[~*`]/gu, '').slice(2, 450);
      const prefix = ['Official index entry: ' + status + '.', introductions[number], 'Adoption varies by client and relay.'].filter(Boolean).join(' ');
      await file(r, 'nip-' + number, title, number + '.md', prefix);
    }
  }
  if (enabled.includes('protocol')) {
    const r = await repository('nostr-protocol/nostr', 'master', fetchText);
    await file(r, 'protocol', 'Nostr architecture, client interoperability and censorship resistance', 'README.md');
  }
  if (enabled.includes('product')) {
    const r = await repository('nostr-buzz/nostr-buzz', 'main', fetchText);
    await file(r, 'buzz-guide', 'Nostr.buzz product, wallet, private chats and onboarding', 'README.md');
    await file(r, 'buzz-protocol', 'Nostr.buzz protocol implementation and interoperability', 'NIP.md');
    // Curated public UI behavior. Link the implemented auth flow and version the explanation with it.
    const path = 'src/components/auth/AuthDialog.tsx';
    const guide = 'Create a Nostr.buzz account from Join on the landing page. Choose to create an account, set a profile and back up the secret key privately. A public npub identifies the account; it cannot sign or recover it. Returning users can use a browser extension or remote signer. Never paste a key or a recovery phrase into an AI chat. Without a backup or another working signer there is no centralized password reset. Relays can decline or delete events, and other people can copy public posts. Changing clients is possible, subject to support for the features and relays used.';
    const authSource = await r.get(path);
    if (!authSource.includes('SignupSteps') || !authSource.includes('LoginPanel')) throw new Error('Onboarding flow changed; review the guide');
    await document('buzz-signup', 'Nostr.buzz signup, account recovery and private key safety', origin + r.repo + '/blob/' + r.sha + '/' + path,
      r.sha, digest(guide + authSource), async () => guide);
    const backupPath = 'src/components/auth/KeyBackup.tsx';
    const backupSource = await r.get(backupPath);
    if (!backupSource.includes('KeyBackupDialog') || !backupSource.includes('downloadKeyFile(nsec)')) throw new Error('Key backup flow changed; review the guide');
    const backup = [
      'Keep a private offline backup of your Nostr secret key. Never send it to anyone or paste it into chat. A public npub cannot recover a lost secret key.',
      'از کلید خصوصی نوستر یک نسخهٔ پشتیبان آفلاین در جای امن نگه دارید. آن را برای کسی نفرستید و در چت وارد نکنید. با کلید عمومی نمی‌توان کلید خصوصی گم‌شده را بازیابی کرد.',
      'احتفظ بنسخة احتياطية من مفتاح نوستر الخاص في مكان آمن دون اتصال. لا ترسله لأحد ولا تلصقه في المحادثة. لا يمكن استعادة المفتاح الخاص المفقود بالمفتاح العام.',
      'When Nostr.buzz holds the key, the account menu offers Back up your key. With an external signer, manage your backup in that signer.',
    ].join('\n');
    await document('buzz-key-backup', 'Nostr.buzz private key backup and account recovery',
      origin + r.repo + '/blob/' + r.sha + '/' + backupPath, r.sha, digest(backup + backupSource), async () => backup);
  }
  if (enabled.includes('blossom')) {
    const r = await repository('hzrd149/blossom', 'HEAD', fetchText);
    await file(r, 'blossom', 'Blossom media hosting and content addressed blobs', 'README.md');
  }
  if (enabled.includes('sites')) {
    for (const host of ['nostr.com', 'nostr.buzz']) {
      const url = 'https://' + host + '/';
      const html = await fetchText(url);
      // Use publisher-controlled page metadata only. Never index timeline posts or comments.
      const title = html.match(/<title[^>]*>([^<]{1,200})<\/title>/iu)?.[1]?.trim();
      if (!title) throw new Error('Missing title at ' + host);
      const description = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']{1,600})/iu)?.[1] || '';
      const text = title + '\n' + description;
      await document('site-' + host, title, url, '', digest(text), async () => text);
    }
  }
  // Fetch before opening the write transaction. A failed refresh preserves the entire prior snapshot.
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('PRAGMA data_version').get().data_version !== generation) throw new Error('Another refresh finished first. Retry this refresh.');
    for (const id of new Set([...previous.keys(), ...changed.map(d => d.id)])) {
      if (!active.has(id) || changed.some(d => d.id === id)) {
        db.prepare('DELETE FROM chunks WHERE document=?').run(id);
        db.prepare('DELETE FROM documents WHERE id=?').run(id);
      }
    }
    for (const item of changed) {
      db.prepare('INSERT INTO documents VALUES(?,?,?,?,?,?)').run(item.id, item.title, item.url, item.revision, item.version, date);
      for (const body of item.chunks) db.prepare('INSERT INTO chunks VALUES(?,?,?)').run(item.id, item.title, body);
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return { sources: active.size, updated: changed.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openIndex(knowledgePath());
  try {
    console.log(await refresh(db, { enabled: process.env.ASSISTANT_KB_SOURCES?.split(',').map(s => s.trim()) }));
  } finally { db.close(); }
}
