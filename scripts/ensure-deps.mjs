// Runs before `npm run dev`: installs packages only when package.json or package-lock.json
// changed since the last install. Installing on every start was slow (npm checks the
// registry each time) and showed nothing while it ran, so the dev server seemed stuck.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const STAMP = 'node_modules/.deps-stamp';

function packagesHash() {
  const hash = createHash('sha256');
  for (const file of ['package.json', 'package-lock.json']) {
    if (existsSync(file)) hash.update(readFileSync(file));
  }
  return hash.digest('hex');
}

const installed = existsSync(STAMP) ? readFileSync(STAMP, 'utf8').trim() : '';
if (!existsSync('node_modules') || installed !== packagesHash()) {
  console.log('Installing packages…');
  execSync('npm install --no-audit --no-fund --prefer-offline', { stdio: 'inherit' });
  // npm may update package-lock.json while installing: stamp what is there now.
  writeFileSync(STAMP, packagesHash());
}
