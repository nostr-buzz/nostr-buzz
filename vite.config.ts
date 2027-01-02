import { execSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { build, type Plugin } from "vite";
import { defineConfig } from "vitest/config";

const root = import.meta.dirname;

/**
 * Identifies this build. `release` is the version number the release workflow gives it
 * (APP_RELEASE, like 1.0.3), shown in Settings. `version` is unique to the build: clients
 * compare it with /version.json to learn about new deploys.
 */
function buildInfo() {
  let commit = (process.env.GITHUB_SHA ?? "").slice(0, 7);
  if (!commit) {
    try {
      commit = execSync("git rev-parse --short=7 HEAD", { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {
      commit = "local";
    }
  }
  const given = process.env.APP_RELEASE ?? "";
  const released = /^\d+\.\d+\.\d+$/.test(given);
  const release = released ? given : latestRelease();
  // A rebuild that only refreshes data (like nostr.json) keeps the live version, so open
  // tabs don't think there is an update.
  if (process.env.APP_VERSION && process.env.APP_BUILT_AT) {
    return { version: process.env.APP_VERSION, release, commit, builtAt: process.env.APP_BUILT_AT };
  }
  const builtAt = new Date().toISOString();
  return { version: released ? `${release}+${commit}` : `${commit}-${Date.now().toString(36)}`, release, commit, builtAt };
}

/** A local build's version: the latest release tag before it (v1.0.3, or desktop-v1.0.2 before that). */
function latestRelease(): string {
  try {
    const tag = execSync("git describe --tags --abbrev=0 --match 'v[0-9]*' --match 'desktop-v[0-9]*'", {
      cwd: root,
      stdio: ["ignore", "pipe", "ignore"],
    }).toString().trim();
    const version = tag.replace(/^(desktop-)?v/, "");
    return /^\d+\.\d+\.\d+$/.test(version) ? version : "";
  } catch {
    return "";
  }
}

const info = buildInfo();

/** A copy of the app's manifest for each icon people can pick (src/lib/appIcon.ts): the same app, another picture. */
function iconManifests(): Plugin {
  const icons = readdirSync(path.resolve(root, "public/icons"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const manifest = (icon: string) =>
    readFileSync(path.resolve(root, "public/manifest.webmanifest"), "utf8").replaceAll("/icons/icon-", `/icons/${icon}/icon-`);
  return {
    name: "nostr-buzz-icon-manifests",
    generateBundle() {
      for (const icon of icons) this.emitFile({ type: "asset", fileName: `icons/${icon}/manifest.webmanifest`, source: manifest(icon) });
    },
    configureServer(server) {
      for (const icon of icons) {
        server.middlewares.use(`/icons/${icon}/manifest.webmanifest`, (_request, response) => {
          response.setHeader("Content-Type", "application/manifest+json");
          response.end(manifest(icon));
        });
      }
    },
  };
}

/** Writes /version.json next to the app, with the newest Android app (ANDROID_RELEASE), which tells older ones about it. */
function versionFile(): Plugin {
  return {
    name: "nostr-buzz-version",
    apply: "build",
    generateBundle() {
      const android = process.env.ANDROID_RELEASE ?? "";
      const source = JSON.stringify({ ...info, ...(/^\d+\.\d+\.\d+$/.test(android) && { android }) });
      this.emitFile({ type: "asset", fileName: "version.json", source });
    },
  };
}

/**
 * Builds src/sw.ts into a single classic script at /sw.js (no shared chunks, no hash),
 * which is what browsers need to register a service worker at the site root.
 */
function serviceWorker(): Plugin {
  const bundle = async (write: boolean, minify: boolean) => {
    const result = await build({
      configFile: false,
      root,
      logLevel: "error",
      publicDir: false,
      resolve: { alias: { "@": path.resolve(root, "./src") } },
      define: { "process.env.NODE_ENV": JSON.stringify(minify ? "production" : "development") },
      build: {
        write,
        minify,
        emptyOutDir: false,
        outDir: path.resolve(root, "dist"),
        copyPublicDir: false,
        lib: { entry: path.resolve(root, "src/sw.ts"), formats: ["iife"], name: "nostrBuzzSw", fileName: () => "sw.js" },
      },
    });
    const output = (Array.isArray(result) ? result[0] : result) as { output?: { type: string; code?: string }[] };
    return output.output?.find((chunk) => chunk.type === "chunk")?.code ?? "";
  };

  return {
    name: "nostr-buzz-service-worker",
    apply: (_config, env) => !process.env.VITEST && (env.command === "serve" || !env.isSsrBuild),
    async closeBundle() {
      if (this.environment?.config.command === "build") await bundle(true, true);
    },
    configureServer(server) {
      server.middlewares.use("/sw.js", (_request, response) => {
        bundle(false, false).then(
          (code) => {
            response.setHeader("Content-Type", "text/javascript");
            response.setHeader("Cache-Control", "no-cache");
            response.end(code);
          },
          (error: unknown) => {
            response.statusCode = 500;
            response.end(`// ${String(error)}`);
          },
        );
      });
    },
  };
}

/** On the live site the server keeps the speech models under /models/. The dev server sends the browser to where they were published. */
function speechModels(): Plugin {
  return {
    name: "nostr-buzz-speech-models",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/models", (request, response) => {
        // Read each time, so a model added while the server runs is found.
        const { files } = JSON.parse(readFileSync(path.join(root, "deploy/models/models.json"), "utf8")) as { files: { path: string; url: string }[] };
        const wanted = (request.url ?? "").split("?")[0];
        const url = files.find((file) => `/${file.path}` === wanted)?.url;
        response.statusCode = url ? 302 : 404;
        if (url) response.setHeader("Location", url);
        response.end();
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ command }) => ({
  server: {
    host: "::",
    port: 8080,
    // Prepare the app's first screens as the server starts, so the first page load waits less.
    warmup: { clientFiles: ["./src/main.tsx", "./src/AppRouter.tsx"] },
    proxy: {
      "/api/meetings": "http://127.0.0.1:8791",
      "/meeting-sfu/rtc": {
        target: "http://127.0.0.1:17880",
        ws: true,
        rewrite: path => path.replace(/^\/meeting-sfu/, ""),
      },
    },
  },
  // Prebundle the lazy wallet and its history dependencies in the same optimizer run.
  optimizeDeps: {
    include: ["onnxruntime-web/wasm", "onnxruntime-web/webgpu", "@buildonspark/spark-sdk", "@buildonspark/spark-sdk/proto/spark", "@buildonspark/spark-sdk/types"],
  },
  define: {
    __APP_VERSION__: JSON.stringify(info.version),
    __APP_RELEASE__: JSON.stringify(info.release),
    __APP_COMMIT__: JSON.stringify(info.commit),
    __APP_BUILT_AT__: JSON.stringify(info.builtAt),
  },
  plugins: [
    speechModels(),
    react(),
    // React Compiler: components skip the work whose inputs did not change, so one new message
    // or reaction no longer redraws every row on the screen. It runs for the built app and the
    // tests. The dev server leaves it out, because it made every page's first load there take
    // seconds: `REACT_COMPILER=1 npm run dev` turns it on to look into something it may cause.
    ...(command === "build" || process.env.VITEST || process.env.REACT_COMPILER ? [babel({ presets: [reactCompilerPreset()] })] : []),
    tailwindcss(),
    serviceWorker(),
    versionFile(),
    iconManifests(),
    {
      // zod decides whether to compile its object checks when each schema is made, by trying
      // `new Function`. The page policy forbids that, and the browser reports every attempt.
      // The setting in src/lib/polyfills.ts comes too late for schemas made while their own
      // chunk loads, so the built copy of zod starts out with compiling switched off.
      name: 'zod-no-eval',
      apply: 'build',
      transform(code: string, id: string) {
        if (!id.replace(/\\/g, '/').endsWith('/zod/v4/core/core.js')) return null;
        const from = 'export const globalConfig = {};';
        if (!code.includes(from)) this.error('zod changed: update the zod-no-eval plugin in vite.config.ts');
        return { code: code.replace(from, 'export const globalConfig = { jitless: true };'), map: null };
      },
    },
    {
      // Vite's dev client pings the server from a blob worker. The shipped policy has no need
      // for one, so it is allowed on the dev server only: the built page is left as it is.
      name: 'dev-worker-policy',
      apply: 'serve',
      transformIndexHtml: (html: string) => html.replace("script-src 'self' 'wasm-unsafe-eval';", "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:;"),
    },
  ],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    // Our runners (deploy/runners/) are slower than a developer's computer.
    testTimeout: process.env.CI ? 30_000 : 5_000,
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/{vite,eslint}.config.*',
      '.agents/**',
      'e2e/**',
    ],
    onConsoleLog(log) {
      return !log.includes("React Router Future Flag Warning");
    },
    env: {
      DEBUG_PRINT_LIMIT: '0', // Suppress DOM output that exceeds AI context windows
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      // In the package, but not among what it exports.
      "nostr-tools/nip77": path.resolve(import.meta.dirname, "./node_modules/nostr-tools/lib/esm/nip77.js"),
    },
  },
}));
