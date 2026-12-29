/**
 * Forgets the stored preview of links, so the next request reads them again:
 *   docker compose exec push node forget-preview.js https://example.com/page
 */
const links = process.argv.slice(2);
if (!links.length) {
  console.error('Usage: node forget-preview.js <link>...');
  process.exit(1);
}
for (const link of links) {
  const answer = await fetch(`http://127.0.0.1:${process.env.PORT ?? 8787}/preview/forget?url=${encodeURIComponent(link)}`, { method: 'POST' });
  const { forgotten, error } = await answer.json();
  console.log(`${link}: ${error ?? (forgotten ? 'forgotten' : 'was not kept')}`);
  if (error) process.exitCode = 1;
}
