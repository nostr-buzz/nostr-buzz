// Build the private engine from a reviewed upstream revision, not a runtime download.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const revision = '013e491ea30aa79cebb9e1c2c9b528f362abfbce';
const source = join(root, '.noscat-build', revision);
const output = join(root, 'src-tauri', 'binaries');
const run = (program, args, options = {}) => execFileSync(program, args, { stdio: 'inherit', ...options });
const capture = (program, args, cwd = root) => execFileSync(program, args, { cwd, encoding: 'utf8' }).trim();
const host = capture('rustc', ['--print', 'host-tuple']);
const target = process.argv.includes('--universal') ? 'universal-apple-darwin' : host;
const targets = target === 'universal-apple-darwin' ? ['aarch64-apple-darwin', 'x86_64-apple-darwin'] : [host];

mkdirSync(output, { recursive: true });
const fresh = !existsSync(join(source, '.git'));
if (fresh) {
    mkdirSync(source, { recursive: true });
    run('git', ['init', source]);
    run('git', ['-C', source, 'remote', 'add', 'origin', 'https://github.com/Letdown2491/noscat.git']);
}
let checkedOut = '';
if (!fresh) {
    try { checkedOut = capture('git', ['rev-parse', '--verify', 'HEAD'], source); } catch { /* incomplete checkout */ }
}
if (checkedOut !== revision) {
    run('git', ['-C', source, 'fetch', '--depth=1', 'origin', revision]);
    run('git', ['-C', source, 'checkout', '--detach', 'FETCH_HEAD']);
}
if (capture('git', ['rev-parse', 'HEAD'], source) !== revision) throw new Error('Unexpected Noscat source revision');

// Restore the pinned SDK before making the single local change. The file-only
// adapter uses up() to start peer probing but does not need its HTTP service proxy.
const sdk = 'crates/noscat-client/src/lib.rs';
run('git', ['-C', source, 'restore', '--source=HEAD', '--', sdk]);
const sdkPath = join(source, sdk);
const original = readFileSync(sdkPath, 'utf8').replace(/\r\n/g, '\n');
const needle = '            s.inbox = Some(out_dir);\n            s.bridge = bridge_to;\n        }\n        self.inner.start_probing();\n        self.inner.rt().block_on(self.inner.ensure_proxy());';
if (original.split(needle).length !== 2) throw new Error('Noscat SDK changed; review file-only setup before building.');
writeFileSync(sdkPath, original.replace(needle, needle.replace('\n        self.inner.rt().block_on(self.inner.ensure_proxy());', '')));

const agentDir = join(source, 'crates', 'noscat', 'src', 'bin');
mkdirSync(agentDir, { recursive: true });
copyFileSync(join(root, 'buzz-connect-agent.rs'), join(agentDir, 'buzz-connect-agent.rs'));
const manifest = join(source, 'Cargo.toml');
const suffix = process.platform === 'win32' ? '.exe' : '';
const builds = [];
for (const triple of targets) {
    const env = { ...process.env, ...(process.platform === 'darwin' ? { MACOSX_DEPLOYMENT_TARGET: '12.0' } : {}) };
    run('cargo', ['build', '--locked', '--release', '--manifest-path', manifest, '-p', 'noscat', '--bin', 'buzz-connect-agent', '--target', triple], { cwd: source, env });
    const binary = join(source, 'target', triple, 'release', 'buzz-connect-agent' + suffix);
    const destination = join(output, 'buzz-connect-agent-' + triple + suffix);
    copyFileSync(binary, destination);
    if (process.platform !== 'win32') chmodSync(destination, 0o755);
    builds.push(destination);
}
if (target === 'universal-apple-darwin') {
    const universal = join(output, 'buzz-connect-agent-universal-apple-darwin');
    run('lipo', ['-create', ...builds, '-output', universal]);
    chmodSync(universal, 0o755);
}
if (process.argv.includes('--test')) {
    run('cargo', ['test', '--locked', '--manifest-path', manifest, '-p', 'noscat', '--bin', 'buzz-connect-agent'], { cwd: source });
}
const version = capture(join(output, 'buzz-connect-agent-' + host + suffix), ['--version']);
if (version !== 'buzz-connect-agent 0.10.0') throw new Error('Bundled engine version mismatch');
