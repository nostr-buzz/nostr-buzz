<div align="center">
  <img src="public/bee.png" alt="nostr.buzz bee" width="120" />
  <h1>nostr.buzz</h1>
  <p><strong>Private chats on Nostr with a BUZZ! 🐝</strong></p>
  <p><a href="https://nostr.buzz">nostr.buzz</a></p>
</div>

<p align="center">
  <a href="https://github.com/nostr-buzz/nostr-buzz/releases/latest/download/nostr.buzz-mac.dmg"><img src=".github/assets/download-mac.svg" alt="Download for Mac" width="148" height="44"></a>
  <a href="https://github.com/nostr-buzz/nostr-buzz/releases/latest/download/nostr.buzz-windows-setup.exe"><img src=".github/assets/download-windows.svg" alt="Download for Windows" width="148" height="44"></a>
  <a href="https://github.com/nostr-buzz/nostr-buzz/releases/latest/download/nostr.buzz-linux.AppImage"><img src=".github/assets/download-linux.svg" alt="Download for Linux" width="148" height="44"></a>
  <a href="https://nostr.buzz"><img src=".github/assets/open-web.svg" alt="Open nostr.buzz in the browser" width="148" height="44"></a>
</p>
<p align="center">
  <sub>Mac: Apple silicon and Intel, macOS 12 or later · Windows 10 or later · Linux: AppImage, or the <a href="https://github.com/nostr-buzz/nostr-buzz/releases/latest">.deb and .rpm</a><br>The apps update themselves.</sub>
</p>

A fast, mobile-friendly [Nostr](https://nostr.com) messenger. Chats are end-to-end encrypted (NIP-17).
Send a **BUZZ** to shake your friend's screen with sound and vibration.

## Features

- 🐝 **BUZZ**: shake your friend's screen with sound + vibration (8-second cooldown, strangers can't buzz you by default)
- 🔒 **Private DMs**: NIP-17 gift-wrapped messages with NIP-44 encryption; metadata stays hidden
- 👥 **Group chats**: encrypted rooms of up to 10 people with an optional group name
- 📎 **Encrypted files**: photos, videos and files are AES-GCM encrypted on-device before upload (Blossom)
- 💬 **Telegram-style chat**: replies, reactions, edit, delete for everyone, emoji picker, drafts, pinned & muted chats, unread badges, Saved messages, message requests
- 📞 **Voice and video calls** use end-to-end encrypted LiveKit rooms with encrypted Nostr invitations. The Calls tab keeps the history.
- 🔔 **Push notifications**: messages and buzzes reach you even with the app closed, decrypted on your device
- 🔄 **Updates itself**: open tabs and installed apps move to each new release on their own, without losing drafts
- ⚡ **Wallet**: connect any Nostr Wallet Connect wallet (Alby Hub, Primal, Coinos…) or create a built-in, self-custodial wallet on Spark with a recovery phrase; send, receive and zap in one tap
- 🪪 **Free name@nostr.buzz addresses** (NIP-05), served by the push server
- 📷 **Scan to chat**: scan someone's QR code with the in-app camera (or from a photo), and show your own
- 📱 **Feels native on phones**: swipe a chat to pin, mute or mark it read, swipe a message to reply, app icon badge
- 🌍 **RTL friendly**: Persian/Arabic messages render right-to-left with the Vazirmatn font
- 🖥️ **Desktop apps** for Mac, Windows and Linux: open `nostr:` links from any app, show notifications, and update themselves
- 🌗 **Light & dark** themes, installable as a PWA, works great from 360px phones to desktops
- ↩️ **Legacy support**: reads NIP-04 DMs and replies with NIP-04 to people who haven't upgraded

Protocol details (including the buzz convention) are documented in [NIP.md](NIP.md).
For public slides, encrypted close-friends stories and profile highlights, see the [Stories guide](docs/stories-nip.md).

The optional **Nostr AI** landing-page assistant supports anonymous text and voice questions about Nostr and this app. Operators can configure a local or external model and enable the isolated widget after validation. See the [assistant architecture and deployment guide](assistant/README.md).

## Development

```bash
npm install
npm run dev      # http://localhost:8080
npm test         # type check, lint, unit tests and production build
npm run build    # production build in dist/
```

Built with React 19, TypeScript, Vite, TailwindCSS 4, shadcn/ui and [Nostrify](https://nostrify.dev).

## Deployment

Every push to `main` runs `.github/workflows/release.yml`, which gives the push a version number (shown in
Settings), tests and builds the app and publishes `dist/` to GitHub Pages at **https://nostr.buzz**
(`public/CNAME`). The build also writes `dist/404.html` so deep links such as `/chat/npub1…` work on
GitHub Pages.

In the repository settings, **Pages → Build and deployment → Source** must be set to **GitHub Actions**.

### Desktop apps

The apps in [`desktop/`](desktop/README.md) show the site itself, so a change to the site reaches them at
once. The same workflow builds the Mac (signed and notarized), Windows and Linux versions of every release
side by side, with the site's version number, publishes them as the latest release, and the installed apps
update themselves.

### Push notifications

GitHub Pages only serves static files, so notifications with the app closed need the small always-on
service in [`push-server/`](push-server/README.md). Host it anywhere that runs Node or Docker, then add a
repository variable `PUSH_SERVER_URL` (Settings → Secrets and variables → Actions → Variables) with its
HTTPS URL and redeploy. Without it, notifications work only while the app is open.

On iPhone and iPad, notifications work after the app is added to the Home Screen.

### Voice and video calls

Outgoing calls use the dedicated CORD-07 broker at `https://push.nostr.buzz`. An installation
can set the GitHub Actions variable `CALL_BROKER_URL` or the Vite build variable
`VITE_CALL_BROKER_URL` to its own HTTPS broker origin. The broker issues short-lived LiveKit
tokens for a fresh room per call. The participants encrypt audio and video frames on their devices.

With the messenger open, it plays a ringtone for an incoming call from a known contact.
A closed PWA uses Web Push. Lock-screen sound and available notification buttons depend on
the browser, notification permissions, and the phone’s sound and Focus settings. Call history
is available in the messenger’s Calls tab.

### GIFs

Chats (the + menu) and posts (the GIF button) search GIFs through [KLIPY](https://klipy.com). Create
an app key in KLIPY's Partner Panel (partner.klipy.com, API Keys), then add it as the repository
variable `KLIPY_APP_KEY` (Settings → Secrets and variables → Actions → Variables) or as the Vite build
variable `VITE_KLIPY_APP_KEY`. Without it, GIF search is hidden. The key ships in the app, so it is a
variable, not a secret.

KLIPY's rules decide how it works ([integration requirements](https://docs.klipy.com/integration-requirements)):
the app asks KLIPY directly, never through our servers; a sent GIF is KLIPY's own link, never a copy;
results keep KLIPY's order; and the search field says "Search KLIPY". So KLIPY sees the searches
and each viewer's device loads the GIF from KLIPY. A new key allows 100 searches an hour until it is
moved to production in the Partner Panel.

### Built-in wallet (Spark)

The Wallet page can create a self-custodial Bitcoin wallet that runs in the browser with Spark's own
SDK ([`@buildonspark/spark-sdk`](https://docs.spark.money/wallets/typescript)): no node, no server, no API key.

- Its engine includes WebAssembly (loaded only when someone opens the built-in wallet), so the Content
  Security Policy in `index.html` allows `'wasm-unsafe-eval'` in `script-src`.
- The recovery phrase is stored on the device, encrypted to the user's Nostr key (NIP-44). Wallets use
  Spark's standard keys (`m/8797555'/1'`), so the phrase also opens them in other Spark wallets.
- Spark-to-Spark payments are free; Lightning payments pay Spark's and the network's fees, shown before paying.

The previous static landing page is kept in [`docs/`](docs/).
