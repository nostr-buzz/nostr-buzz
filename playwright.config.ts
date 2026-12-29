import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests of the main paths, on the built app (`npx vite build` first, then
 * `npx playwright test`). Relays are played by e2e/relay.ts, so nothing leaves the computer.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Our runners (deploy/runners/) are slower than a developer's computer.
  workers: process.env.CI ? 2 : 4,
  timeout: process.env.CI ? 150_000 : 45_000,
  // A busy runner needs about 20 s to open the app and fill the feed.
  expect: { timeout: process.env.CI ? 45_000 : 15_000 },
  reporter: process.env.CI ? 'github' : 'line',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    channel: 'chrome',
    // The runners have no graphics card, and drawing the 3D bee without one starves the page. As on any
    // device without 3D, the app then shows its still picture.
    launchOptions: { args: process.env.CI ? ['--disable-3d-apis'] : [] },
    // The service worker would answer for the app: these tests are about the app itself.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'computer', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome' } },
  ],
  webServer: {
    command: 'npx vite preview --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
  },
});
