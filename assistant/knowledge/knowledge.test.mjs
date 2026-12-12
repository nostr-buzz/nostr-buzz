import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openIndex, refresh } from './refresh.mjs';
import { search } from './index.mjs';
import { reviewedAnswer } from './reviewed.mjs';

const ids = ['01','04','05','07','17','19','42','44','46','57','65','98'];
test('reviewed beginner answers require a specific question and its indexed immutable source', () => {
  const revision = 'b'.repeat(40);
  const docs = [
    {id:'nip-57', url:'https://github.com/nostr-protocol/nips/blob/' + revision + '/57.md'},
    {id:'buzz-key-backup', url:'https://github.com/nostr-buzz/nostr-buzz/blob/' + revision + '/src/components/auth/KeyBackup.tsx'},
    {id:'nip-01', url:'https://github.com/nostr-protocol/nips/blob/' + revision + '/01.md'},
  ];
  for (const [question, source, sample] of [
    ['What is a zap receipt?', docs[0], '9735'],
    ['ما هو إيصال زاب في NIP-57؟ أجب بجملة واحدة بالعربية.', docs[0], 'بعد سدادها'],
    ['رسید زپ چیست؟', docs[0], 'فاکتور پرداخت شده'],
    ['Please explain how people can safely back up their private key.', docs[1], 'offline backup'],
    ['چطور از کلید خصوصی خودم نسخهٔ پشتیبان بگیرم؟', docs[1], 'پشتیبان آفلاین'],
    ['تو در یه جمله بگو چطور می‌تونم از کلید خصوصی خود نسخه پشتیبان بگیرن', docs[1], 'پشتیبان آفلاین'],
    ['كيف أحتفظ بنسخة احتياطية من مفتاحي الخاص؟', docs[1], 'دون اتصال'],
    ['What are Nostr relays?', docs[2], 'subscription filters'],
    ['ما دور خادم الترحيل في شبكة نوستر؟', docs[2], 'الأحداث'],
  ]) {
    const answer = reviewedAnswer(question, docs);
    assert.equal(answer?.source, source, question);
    assert.ok(answer.text.includes(sample));
  }
  for (const question of ['How do I validate a zap receipt?', 'What is a zap receipt? Can you show code?',
    'How do I back up my Bitcoin wallet?', 'What is a zap receipt in NIP-17?']) {
    assert.equal(reviewedAnswer(question, docs), undefined);
  }
  assert.equal(reviewedAnswer('What is a zap receipt?', [{id:'nip-57', url:'https://example.com/57.md'}]), undefined);
});
function referenceFixture() {
  const commit = 'a'.repeat(40), tree = 'b'.repeat(40);
  const files = new Map([['README.md', ids.map(id => '- [NIP-' + id + ': Document ' + id + '](' + id + '.md)' +
    (id === '04' ? ' — unrecommended, deprecated in favor of NIP-17' : '')).join('\n')]]);
  for (const id of ids) files.set(id + '.md', '# NIP-' + id + '\n\n`draft` `optional`\n\n' +
    (id === '57' ? 'Lightning Zaps' : id === '01' ? 'Relay WebSocket protocol and signed events' : 'Document ' + id));
  const requests = [];
  return { requests, async fetchText(url) {
    requests.push(url);
    const { pathname } = new URL(url);
    if (pathname.endsWith('commits/master')) return JSON.stringify({sha:commit, commit:{tree:{sha:tree}}});
    if (pathname.endsWith('/git/trees/' + tree)) return JSON.stringify({tree:Array.from(files.keys(),(path,i)=>({path,sha:(i+1).toString(16).padStart(40,'0'),type:'blob'}))});
    assert.ok(url.startsWith('https://raw.githubusercontent.com/nostr-protocol/nips/' + commit + '/'));
    const value = files.get(pathname.split('/').at(-1));
    assert.ok(value);
    return value;
  }};
}

test('verified status, multilingual queries, immutable citations and unknown NIP handling', async t => {
  const db = openIndex(':memory:'); t.after(() => db.close());
  const src = referenceFixture();
  await refresh(db, {enabled:['nips'], fetchText:src.fetchText});
  const [result] = search(db, 'نیپ ۰۴');
  assert.equal(result.id,'nip-04');
  assert.match(result.text,/unrecommended, deprecated/);
  assert.match(result.text,/optional/);
  assert.match(result.url,/github.com\/nostr-protocol\/nips\/blob\/[a-f0-9]{40}\/04.md$/);
  assert.ok(Date.parse(result.updatedAt));
  assert.equal(search(db,'زپ چیست؟')[0].id,'nip-57');
  assert.match(search(db,'ما هو إيصال الزاب؟')[0].text.slice(0,700),/9735 إيصال تصدره خدمة المستلم بعد سداد الفاتورة/);
  assert.equal(search(db,'What is Nostr?')[0].id,'nip-01');
  for (const question of ['What are Nostr relays?', 'رله در نستر چه کاری انجام می‌دهد؟', 'نقش رله در NIP-01 چیست؟']) {
    const [relay] = search(db, question, {limit:1});
    assert.equal(relay.id,'nip-01');
    assert.match(relay.text.slice(0,700),/رویدادهای مطابق فیلتر را به مشترکان می‌فرستد/);
    assert.match(relay.url,/\/01\.md$/);
  }
  assert.deepEqual(search(db,'NIP-999'),[]);
  assert.deepEqual(search(db,'"+))'),[]);
  db.prepare('INSERT INTO documents VALUES(?,?,?,?,?,?)').run('buzz-key-backup','Account key backup','https://nostr.buzz','v1','v1','2026-01-01');
  db.prepare('INSERT INTO chunks(document,title,body) VALUES(?,?,?)').run('buzz-key-backup','Account key backup','Keep a private offline backup.');
  for (const question of ['How do I back up my private key?', 'چطور از کلید خصوصی‌ام پشتیبان بگیرم؟', 'كيف أحتفظ بنسخة احتياطية من مفتاحي الخاص؟']) {
    assert.deepEqual(search(db,question).map(row => row.id), ['buzz-key-backup']);
  }
  assert.equal(search(db,'NIP-46 private key backup')[0].id,'nip-46');
});

test('incremental refresh skips unchanged files and failed refresh preserves the prior index', async t => {
  const db = openIndex(':memory:'); t.after(() => db.close());
  const src = referenceFixture(), options = {enabled:['nips'], fetchText:src.fetchText};
  await refresh(db, options);
  src.requests.length = 0;
  assert.deepEqual(await refresh(db, options),{sources:13,updated:0});
  assert.equal(src.requests.filter(url => url.endsWith('/01.md')).length,0);
  await assert.rejects(refresh(db,{enabled:['sites'], fetchText:async()=>{ throw new Error('offline'); }}),/offline/);
  assert.equal(search(db,'NIP-17')[0].id,'nip-17');
  await assert.rejects(refresh(db,{enabled:['https://untrusted.example/']}), /Unknown/);
  await refresh(db, {enabled:['sites'],fetchText: async()=>'<title>Nostr guide</title><div>User-submitted spam</div>'});
  assert.deepEqual(search(db,'NIP-17'),[]);
  assert.deepEqual(search(db,'spam'),[]);
});

test('a running read-only API connection sees refreshed documents without restarting', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'nostr-ai-index-'));
  const path = join(directory, 'knowledge.sqlite');
  const writer = openIndex(path);
  const reader = new DatabaseSync(path, {readOnly:true});
  t.after(() => { reader.close(); writer.close(); rmSync(directory, {recursive:true, force:true}); });
  const options = word => ({enabled:['sites'], fetchText: async () => '<title>' + word + '</title>'});
  await refresh(writer,options('Initial'));
  assert.ok(search(reader,'Initial').length);
  await refresh(writer,options('Replacement'));
  assert.deepEqual(search(reader,'Initial'),[]);
  assert.equal(search(reader,'Replacement').length,2);
});
