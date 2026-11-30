import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = join(root, 'dist-wallet-host');

await build({
  root,
  configFile: false,
  envDir: false,
  publicDir: false,
  resolve: { alias: { '@': join(root, 'src') } },
  ssr: {
    target: 'node',
    external: ['@buildonspark/spark-sdk', '@nostrify/nostrify', 'nostr-tools'],
    noExternal: true,
  },
  build: {
    ssr: 'src/lib/wallet/sparkHostedRuntime.ts',
    target: 'node24',
    outDir,
    emptyOutDir: false,
    rolldownOptions: { output: { format: 'es', entryFileNames: 'index.mjs' } },
  },
});

await writeFile(join(outDir, '.gitignore'), '*\n');
