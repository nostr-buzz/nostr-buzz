// The version of each release (site and apps), for the release workflow (.github/workflows/release.yml).
//
//   node version.mjs next [latest released]  prints the version to release: the one in
//                                            tauri.conf.json, or the one after the latest
//                                            release when that is not older
//   node version.mjs set <version>           puts it in tauri.conf.json and Cargo.toml
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const CONFIG = here('src-tauri/tauri.conf.json');
const CARGO = here('src-tauri/Cargo.toml');

const parse = (version) => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '');
  if (!match) throw new Error(`Not a version: ${version}`);
  return match.slice(1).map(Number);
};

const isNewer = (a, b) => {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
};

const [command, value] = process.argv.slice(2);

if (command === 'next') {
  const wanted = JSON.parse(readFileSync(CONFIG, 'utf8')).version;
  if (!value || isNewer(parse(wanted), parse(value))) {
    parse(wanted);
    console.log(wanted);
  } else {
    const [major, minor, patch] = parse(value);
    console.log(`${major}.${minor}.${patch + 1}`);
  }
} else if (command === 'set') {
  parse(value);
  const edit = (file, change) => writeFileSync(file, change(readFileSync(file, 'utf8')));
  edit(CONFIG, (text) => text.replace(/"version": "[^"]*"/, `"version": "${value}"`));
  edit(CARGO, (text) => text.replace(/^version = "[^"]*"/m, `version = "${value}"`));
} else {
  throw new Error('usage: node version.mjs next [latest] | set <version>');
}
