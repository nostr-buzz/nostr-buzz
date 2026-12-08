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

1. Set the same version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`.
2. Push a tag `desktop-v<version>`. The `Desktop app` workflow drafts the release and adds the
   Windows and Linux installers with their signed updates.
3. On a Mac: `./release-mac.sh desktop-v<version>` builds, signs and notarizes the Mac version
   and adds it.
4. `./release-manifest.sh desktop-v<version>` adds `latest.json`, from the signatures.
5. Publish the draft. Installed apps update from it within 6 hours.

Updates are signed with `~/.tauri/nostr-buzz-updater.key`; its password is in the Mac's Keychain
(`nostr-buzz-updater`), and the workflow has both as the secrets `TAURI_SIGNING_PRIVATE_KEY` and
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Keep a backup: without the key, installed apps can't be
updated any more.

The Mac build needs `rustup target add x86_64-apple-darwin` and, once, the notary profile:
`xcrun notarytool store-credentials nostr-buzz-notary --apple-id <Apple ID> --team-id <team>`.

## Icons

`src-tauri/icons` comes from the app icon:

```sh
swift make-icon.swift ../public/icons/icon-512.png /tmp/icons
npx tauri icon /tmp/icons/other.png -o src-tauri/icons      # Windows and Linux
npx tauri icon /tmp/icons/mac.png -o /tmp/icons/mac && cp /tmp/icons/mac/icon.icns src-tauri/icons/
```
