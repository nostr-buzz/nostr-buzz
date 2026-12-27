# nostr.buzz for desktop

nostr.buzz in its own window on Mac, Windows and Linux, built with [Tauri 2](https://tauri.app).

- The window shows https://nostr.buzz itself, so the app is always the latest version. Links to
  other sites open in the browser.
- It is the computer's app for `nostr:` links: a link clicked in any app or web page opens its
  profile, post or article in the window, without a reload. Private keys (`nsec`) are refused.
- The site's notifications become the computer's own (`src-tauri/src/page.js`); a click opens the
  chat. The site may use notifications and nothing else of the app (`capabilities/site.json`).
- On a Mac, closing the window keeps the app running, so notifications still arrive.
- It updates itself: at start and every 6 hours it reads `latest.json` from the latest GitHub
  release, checks the update's signature, puts it in place and offers a restart.

The site knows it runs here from `window.nostrBuzzDesktop` (`src/lib/desktop.ts`).

## Develop

```sh
npm ci
npm run dev                                   # the app, built for debugging
cargo test --manifest-path src-tauri/Cargo.toml
```

Linux needs `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`.

## Release

Push to `main`. Every push puts a new version of the site live, and the apps show it at once. The
apps themselves are built only when their own code changed since the last release: `desktop/` for
Mac, Windows and Linux, `android/` for Android. The `Release` workflow
(`.github/workflows/release.yml`) does it:

1. It picks the version: the one after the latest release, or the one in `tauri.conf.json` when
   that is newer. Set it there to move to 1.1.0 or 2.0.0 (`version.mjs`). The site shows it in
   Settings.
2. It builds the site and, when `desktop/` changed, the Mac (Apple silicon and Intel), Windows and
   Linux versions side by side. On the Mac it signs with the Developer ID and notarizes the app and the disk image. The
   site goes live as soon as its tests pass.
3. When no app was built, that is all: the last release stays the latest. Otherwise an app that did
   not change is carried over from it. Once every version is built and the site's tests pass, it writes `latest.json`
   (`release-manifest.sh`) and makes the release in one step, public and complete: there is never
   a draft, and nothing half built is published. Installed apps find it
   within 30 minutes (and at every start): the site shows "New version available" with an Update
   button, and on Update the app downloads it with its progress shown, installs it and restarts.
   "Later" leaves a small pill to update in one click. (Apps before 1.0.4 update the old way, with
   a Restart dialog.)

To build every app without a change, run the workflow from the Actions tab with "Build all the apps". When a build fails, no release is
made and nothing reaches the installed apps; "Re-run failed jobs" finishes it. When GitHub
has no free machine for a job (its Apple silicon Macs are sometimes all busy), `Retry release`
(`.github/workflows/retry-release.yml`) runs it again by itself, up to twice, and builds the Mac
version on an Intel Mac then.

The workflow's secrets:

- `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` sign the updates. The key
  is `~/.tauri/nostr-buzz-updater.key` and its password is in the Mac's Keychain
  (`nostr-buzz-updater`). Keep a backup: without the key, installed apps can't be updated any more.
- `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_TEAM_ID`, `APPLE_ID` and
  `APPLE_PASSWORD` sign and notarize the Mac version. `./setup-github.sh` sets them once, from the
  Developer ID in the Keychain and an app-specific password of the Apple ID. Run it again when
  the certificate or the password changes.

## Icons

`src-tauri/icons` comes from the app icon:

```sh
swift make-icon.swift ../public/icons/icon-512.png /tmp/icons
npx tauri icon /tmp/icons/other.png -o src-tauri/icons      # Windows and Linux
npx tauri icon /tmp/icons/mac.png -o /tmp/icons/mac && cp /tmp/icons/mac/icon.icns src-tauri/icons/
```
