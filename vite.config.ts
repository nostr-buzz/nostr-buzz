import { execSync } from "node:child_process";
import path from "node:path";

import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { build, type Plugin, type ResolvedConfig } from "vite";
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

/** Writes /version.json next to the app. */
function versionFile(): Plugin {
  return {
    name: "nostr-buzz-version",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify(info) });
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

/** A separate origin and module graph keep widget dependencies out of the landing page's critical path. */
function assistantWidget(): Plugin {
  let config: ResolvedConfig;
  const output = {
    entryFileNames: "assets/nostrai-[name]-[hash].js",
    chunkFileNames: "assets/nostrai-[name]-[hash].js",
    assetFileNames: "assets/nostrai-[name]-[hash][extname]",
  };
  return {
    name: "nostr-ai-widget",
    apply: (_config, env) => env.command === "build" && !env.isSsrBuild,
    configResolved(resolved) { config = resolved; },
    async writeBundle({ dir }) {
      if (!dir || !config.env.VITE_ASSISTANT_ORIGIN) return;
      await build({
        root,
        mode: config.mode,
        configFile: false,
        publicDir: false,
        logLevel: "error",
        plugins: [react()],
        resolve: { alias: { "@": path.resolve(root, "src") } },
        worker: { rolldownOptions: { output } },
        build: {
          outDir: dir,
          emptyOutDir: false,
          copyPublicDir: false,
          rolldownOptions: { input: path.resolve(root, "assistant.html"), output },
        },
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(() => ({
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
    include: ["@buildonspark/spark-sdk", "@buildonspark/spark-sdk/proto/spark", "@buildonspark/spark-sdk/types"],
  },
  define: {
    __APP_VERSION__: JSON.stringify(info.version),
    __APP_RELEASE__: JSON.stringify(info.release),
    __APP_COMMIT__: JSON.stringify(info.commit),
    __APP_BUILT_AT__: JSON.stringify(info.builtAt),
  },
  plugins: [
    react(),
    tailwindcss(),
    serviceWorker(),
    assistantWidget(),
    versionFile(),
  ],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/{vite,eslint}.config.*',
      '.agents/**',
      'assistant/**', // Backend tests use node:test and the worker's Python runner.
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
    },
  },
}));
