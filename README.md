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
  <a href="https://github.com/nostr-buzz/nostr-buzz/releases/latest/download/nostr.buzz-android.apk"><img src=".github/assets/download-android.svg" alt="Download for Android" width="148" height="44"></a>
  <a href="https://nostr.buzz"><img src=".github/assets/open-web.svg" alt="Open nostr.buzz in the browser" width="148" height="44"></a>
</p>
<p align="center">
  <sub>Mac: Apple silicon and Intel, macOS 12 or later · Windows 10 or later · Linux: AppImage, or the <a href="https://github.com/nostr-buzz/nostr-buzz/releases/latest">.deb and .rpm</a> · Android: APK<br>The desktop apps update themselves.</sub>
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
- 🎨 **Looks**: colours, fonts and a picture for the whole app or for your profile; ready ones, ones other people share, and your own
- 🧩 **Hive your way**: your own feeds and profile tabs with filters, what Home shows, the side menu's order, and covers over strangers' media and reported posts
- 🎵 **Music and podcasts**: songs, albums and playlists in the Library, with one player that keeps going while you read or chat
- 🎲 **Shared apps and quizzes**: small webxdc apps and games to play together, closed off from the internet, and quizzes with results to share
- 📚 **Books and look it up**: read PDF and EPUB files, review books, and talk about Wikipedia articles and archive.org items
- 💌 **Letters**: sealed letters on paper you choose, with stickers
- 💛 **Fuller profiles**: Top 8, love list, posting streak, birthday and a picture in any emoji's shape
- ⚡ **Wallet**: connect any Nostr Wallet Connect wallet (Alby Hub, Primal, Coinos…) or create a built-in, self-custodial wallet on Spark with a recovery phrase; send, receive and zap in one tap
- 🪪 **Free name@nostr.buzz addresses** (NIP-05), served by the push server; a checked address is also the link to the profile (`nostr.buzz/name`, or `nostr.buzz/name@site.com` for an address elsewhere) and to the chat (`nostr.buzz/chat/name`)
- 📷 **Scan to chat**: scan someone's QR code with the in-app camera (or from a photo), and show your own
- 📱 **Feels native on phones**: swipe a chat to pin, mute or mark it read, swipe a message to reply, app icon badge
- 🌍 **RTL friendly**: Persian/Arabic messages render right-to-left with the Vazirmatn font
- 🖥️ **Desktop apps** for Mac, Windows and Linux: open `nostr:` links from any app, show notifications, and update themselves
- 🤖 **Android app** (APK): calls ring full screen and show in the phone's call list
- 🌗 **Light & dark** themes, installable as a PWA, works great from 360px phones to desktops
- ↩️ **Legacy support**: reads NIP-04 DMs and replies with NIP-04 to people who haven't upgraded

## Supported NIPs

nostr.buzz speaks **92 [NIPs](https://github.com/nostr-protocol/nips)**, the shared rules that let Nostr apps work together.

### 🧱 Core and identity

| | NIP | Name | In nostr.buzz |
|:-:|:-:|:--|:--|
| ✅ | [01](https://github.com/nostr-protocol/nips/blob/master/01.md) | **Basic protocol** | Signed events, profiles and live subscriptions |
| ✅ | [02](https://github.com/nostr-protocol/nips/blob/master/02.md) | **Follow list** | Follow people and see who follows you |
| ✅ | [05](https://github.com/nostr-protocol/nips/blob/master/05.md) | **Internet identifiers** | Free `name@nostr.buzz` addresses, and a check of everyone else's |
| ✅ | [08](https://github.com/nostr-protocol/nips/blob/master/08.md) | **Old mentions** | The old `#[0]` form in posts shows as a real mention |
| ✅ | [09](https://github.com/nostr-protocol/nips/blob/master/09.md) | **Event deletion** | Delete your posts, reactions and messages |
| ✅ | [11](https://github.com/nostr-protocol/nips/blob/master/11.md) | **Relay information** | Details, rules and supported NIPs of every relay |
| ✅ | [19](https://github.com/nostr-protocol/nips/blob/master/19.md) | **bech32 entities** | `npub`, `nprofile`, `note`, `nevent` and `naddr` links open at `nostr.buzz/…` |
| ✅ | [21](https://github.com/nostr-protocol/nips/blob/master/21.md) | **`nostr:` links** | The desktop and Android apps open them; browsers can too |
| ✅ | [24](https://github.com/nostr-protocol/nips/blob/master/24.md) | **Extra metadata** | Display names, banners, websites, birthdays and bot accounts |
| ✅ | [31](https://github.com/nostr-protocol/nips/blob/master/31.md) | **Unknown events** | A readable `alt` text on the app's own kinds, shown for kinds it does not draw |
| ✅ | [39](https://github.com/nostr-protocol/nips/blob/master/39.md) | **Outside identities** | Link and prove your accounts on GitHub, X, Bluesky, Mastodon and Telegram |
| ✅ | [62](https://github.com/nostr-protocol/nips/blob/master/62.md) | **Request to vanish** | Ask one relay, or all of them, to erase you |
| ✅ | [65](https://github.com/nostr-protocol/nips/blob/master/65.md) | **Relay list** | Your relays follow you to every device |
| ✅ | [66](https://github.com/nostr-protocol/nips/blob/master/66.md) | **Relay discovery** | Find relays that answer now, and add them |
| ✅ | [67](https://github.com/nostr-protocol/nips/blob/master/67.md) | **Complete answers** | Reads everything a relay has when copying your posts |
| ✅ | [77](https://github.com/nostr-protocol/nips/blob/master/77.md) | **Negentropy sync** | Compares relays quickly, and copies what each one lacks |
| ✅ | [78](https://github.com/nostr-protocol/nips/blob/master/78.md) | **App data** | Settings synced between devices, encrypted |
| ✅ | [89](https://github.com/nostr-protocol/nips/blob/master/89.md) | **App handlers** | "Open with" offers other apps for kinds shown elsewhere |

### 🔑 Sign-in and security

| | NIP | Name | In nostr.buzz |
|:-:|:-:|:--|:--|
| ✅ | [06](https://github.com/nostr-protocol/nips/blob/master/06.md) | **Seed words** | Sign in with 12 to 24 words |
| ✅ | [07](https://github.com/nostr-protocol/nips/blob/master/07.md) | **Browser extensions** | Sign in with a `window.nostr` extension |
| ✅ | [13](https://github.com/nostr-protocol/nips/blob/master/13.md) | **Proof of work** | Post with work that strict relays ask for, and see it on posts |
| ✅ | [42](https://github.com/nostr-protocol/nips/blob/master/42.md) | **Relay authentication** | Signs in to relays that ask for it |
| ✅ | [43](https://github.com/nostr-protocol/nips/blob/master/43.md) | **Relay membership** | Join a relay with an invite code, invite others, or leave |
| ✅ | [44](https://github.com/nostr-protocol/nips/blob/master/44.md) | **Encrypted payloads** | Version 2 encryption for chats, calls and synced settings |
| ✅ | [46](https://github.com/nostr-protocol/nips/blob/master/46.md) | **Remote signing** | Sign in with Amber, nsec.app and other signers, or let nostr.buzz sign for other apps |
| ✅ | [49](https://github.com/nostr-protocol/nips/blob/master/49.md) | **Encrypted keys** | Sign in with an `ncryptsec` key, and back yours up behind a password |
| ✅ | [55](https://github.com/nostr-protocol/nips/blob/master/55.md) | **Android signer** | Sign in with Amber or another signer app on the same phone |
| ✅ | [59](https://github.com/nostr-protocol/nips/blob/master/59.md) | **Gift wrap** | Hides who writes to whom |
| ✅ | [70](https://github.com/nostr-protocol/nips/blob/master/70.md) | **Protected events** | Protected posts, and reposts that never copy them |
| ✅ | [86](https://github.com/nostr-protocol/nips/blob/master/86.md) | **Relay management** | Run your relay from the app: people, posts, kinds, roles and invite codes |
| ✅ | [98](https://github.com/nostr-protocol/nips/blob/master/98.md) | **HTTP auth** | Signed requests for addresses, wallet and calls |

### 💬 Chats and groups

| | NIP | Name | In nostr.buzz |
|:-:|:-:|:--|:--|
| ✅ | [04](https://github.com/nostr-protocol/nips/blob/master/04.md) | **Legacy direct messages** | Reads old chats and answers people who have not upgraded |
| ✅ | [17](https://github.com/nostr-protocol/nips/blob/master/17.md) | **Private direct messages** | End-to-end encrypted chats, groups and files |
| ✅ | [28](https://github.com/nostr-protocol/nips/blob/master/28.md) | **Public chat** | Open rooms anyone can join |
| ✅ | [29](https://github.com/nostr-protocol/nips/blob/master/29.md) | **Relay-based groups** | Join, reply, invite, and manage members |
| ✅ | [40](https://github.com/nostr-protocol/nips/blob/master/40.md) | **Expiration** | Disappearing messages and stories |
| ✅ | [A4](https://github.com/nostr-protocol/nips/blob/master/A4.md) | **Public messages** | Write to someone in the open, outside any thread |
| ✅ | [C7](https://github.com/nostr-protocol/nips/blob/master/C7.md) | **Chats** | Group messages with quoted replies |

### 📰 Posts and reading

| | NIP | Name | In nostr.buzz |
|:-:|:-:|:--|:--|
| ✅ | [10](https://github.com/nostr-protocol/nips/blob/master/10.md) | **Text notes and threads** | Posts and full conversations |
| ✅ | [14](https://github.com/nostr-protocol/nips/blob/master/14.md) | **Subjects** | Titles of notes, kept in replies |
| ✅ | [18](https://github.com/nostr-protocol/nips/blob/master/18.md) | **Reposts** | Repost and quote |
| ✅ | [22](https://github.com/nostr-protocol/nips/blob/master/22.md) | **Comments** | Comments on articles, media and more |
| ✅ | [23](https://github.com/nostr-protocol/nips/blob/master/23.md) | **Long-form content** | Write and read articles, with drafts |
| ✅ | [25](https://github.com/nostr-protocol/nips/blob/master/25.md) | **Reactions** | Likes and emoji reactions |
| ✅ | [27](https://github.com/nostr-protocol/nips/blob/master/27.md) | **Text references** | Mention people and quote posts in text |
| ✅ | [30](https://github.com/nostr-protocol/nips/blob/master/30.md) | **Custom emoji** | Emoji packs and stickers |
| ✅ | [32](https://github.com/nostr-protocol/nips/blob/master/32.md) | **Labeling** | Label posts and see their labels |
| ✅ | [36](https://github.com/nostr-protocol/nips/blob/master/36.md) | **Sensitive content** | Marked posts stay folded until you open them |
| ✅ | [37](https://github.com/nostr-protocol/nips/blob/master/37.md) | **Drafts** | Drafts on all your devices, encrypted |
| ✅ | [38](https://github.com/nostr-protocol/nips/blob/master/38.md) | **Statuses** | What you are doing or listening to, on your profile |
| ✅ | [48](https://github.com/nostr-protocol/nips/blob/master/48.md) | **Bridged posts** | Says where a post from Mastodon, Bluesky or the web came from |
| ✅ | [54](https://github.com/nostr-protocol/nips/blob/master/54.md) | **Wiki** | Read, write and improve wiki pages |
| ✅ | [73](https://github.com/nostr-protocol/nips/blob/master/73.md) | **Outside content** | Links comments to books, films, places and web pages |
| ✅ | [7D](https://github.com/nostr-protocol/nips/blob/master/7D.md) | **Threads** | Titled threads and their replies |
| ✅ | [84](https://github.com/nostr-protocol/nips/blob/master/84.md) | **Highlights** | Highlight passages in articles |
| ✅ | [88](https://github.com/nostr-protocol/nips/blob/master/88.md) | **Polls** | Ask and vote |
| ✅ | [CD](https://github.com/nostr-protocol/nips/blob/master/CD.md) | **Slash commands** | Offers the commands you added while you write |

### 🖼️ Media and live

| | NIP | Name | In nostr.buzz |
|:-:|:-:|:--|:--|
| ✅ | [35](https://github.com/nostr-protocol/nips/blob/master/35.md) | **Torrents** | Find and share torrents |
| ✅ | [53](https://github.com/nostr-protocol/nips/blob/master/53.md) | **Live streams and spaces** | Watch streams with live chat, and join audio rooms |
| ✅ | [5A](https://github.com/nostr-protocol/nips/blob/master/5A.md) | **Static websites** | Publish a folder as a site, and open others |
| ✅ | [68](https://github.com/nostr-protocol/nips/blob/master/68.md) | **Pictures** | A picture-first feed |
| ✅ | [71](https://github.com/nostr-protocol/nips/blob/master/71.md) | **Videos** | Long and short videos |
| ✅ | [92](https://github.com/nostr-protocol/nips/blob/master/92.md) | **Media attachments** | Sizes, previews and descriptions travel with each file |
| ✅ | [94](https://github.com/nostr-protocol/nips/blob/master/94.md) | **File metadata** | Share any file, with its hash checked on download |
| ✅ | [A0](https://github.com/nostr-protocol/nips/blob/master/A0.md) | **Voice messages** | Voice notes and voice replies |
| ✅ | [B7](https://github.com/nostr-protocol/nips/blob/master/B7.md) | **Blossom** | Uploads to the media servers you choose |
| ✅ | [F4](https://github.com/nostr-protocol/nips/blob/master/F4.md) | **Podcasts** | Listen to podcasts, and publish your own |

### 🧭 Discovery and community

| | NIP | Name | In nostr.buzz |
|:-:|:-:|:--|:--|
| ✅ | [15](https://github.com/nostr-protocol/nips/blob/master/15.md) | **Marketplace** | Shows the shops and products of the older marketplace |
| ✅ | [34](https://github.com/nostr-protocol/nips/blob/master/34.md) | **Git** | Repositories, issues, patches and pull requests |
| ✅ | [45](https://github.com/nostr-protocol/nips/blob/master/45.md) | **Counting** | Follower counts without downloading the lists |
| ✅ | [50](https://github.com/nostr-protocol/nips/blob/master/50.md) | **Search** | Search for people and posts |
| ✅ | [51](https://github.com/nostr-protocol/nips/blob/master/51.md) | **Lists** | Bookmarks, pins, blocks, interests, people lists and follow packs |
| ✅ | [52](https://github.com/nostr-protocol/nips/blob/master/52.md) | **Calendar events** | Events with answers from guests |
| ✅ | [56](https://github.com/nostr-protocol/nips/blob/master/56.md) | **Reporting** | Report posts and people |
| ✅ | [58](https://github.com/nostr-protocol/nips/blob/master/58.md) | **Badges** | Collect, award and wear badges |
| ✅ | [64](https://github.com/nostr-protocol/nips/blob/master/64.md) | **Chess** | Replay and share games |
| ✅ | [69](https://github.com/nostr-protocol/nips/blob/master/69.md) | **Peer-to-peer trades** | Open offers to buy and sell bitcoin |
| ✅ | [72](https://github.com/nostr-protocol/nips/blob/master/72.md) | **Moderated communities** | Post in communities, with moderator approval |
| ✅ | [82](https://github.com/nostr-protocol/nips/blob/master/82.md) | **Apps** | Apps with their versions and files |
| ✅ | [85](https://github.com/nostr-protocol/nips/blob/master/85.md) | **Trusted assertions** | Trust scores from the provider you choose |
| ✅ | [90](https://github.com/nostr-protocol/nips/blob/master/90.md) | **Data vending machines** | Custom feeds from feed services, free or paid |
| ✅ | [99](https://github.com/nostr-protocol/nips/blob/master/99.md) | **Classified listings** | A market to buy and sell |
| ✅ | [B0](https://github.com/nostr-protocol/nips/blob/master/B0.md) | **Web bookmarks** | Save links and see what others save |
| ✅ | [C0](https://github.com/nostr-protocol/nips/blob/master/C0.md) | **Code snippets** | Share code, with colours |
| ✅ | [CC](https://github.com/nostr-protocol/nips/blob/master/CC.md) | **Geocaching** | Hide boxes, find them and prove it |

### ⚡ Bitcoin

| | NIP | Name | In nostr.buzz |
|:-:|:-:|:--|:--|
| ✅ | [47](https://github.com/nostr-protocol/nips/blob/master/47.md) | **Nostr Wallet Connect** | Connect any wallet, or connect other apps to the built-in one |
| ✅ | [57](https://github.com/nostr-protocol/nips/blob/master/57.md) | **Lightning zaps** | Zap posts, people and streams, with splits |
| ✅ | [60](https://github.com/nostr-protocol/nips/blob/master/60.md) | **Cashu wallet** | An ecash wallet kept on your relays |
| ✅ | [61](https://github.com/nostr-protocol/nips/blob/master/61.md) | **Nutzaps** | Send and receive zaps in ecash |
| ✅ | [75](https://github.com/nostr-protocol/nips/blob/master/75.md) | **Zap goals** | Raise sats for a goal |
| ✅ | [87](https://github.com/nostr-protocol/nips/blob/master/87.md) | **Mint discovery** | Find ecash mints, with recommendations |
| ✅ | [A3](https://github.com/nostr-protocol/nips/blob/master/A3.md) | **Payment addresses** | Show other ways to pay you on your profile |

Protocol details of nostr.buzz's own formats, such as the BUZZ, calls and games, are in [NIP.md](NIP.md).
For public slides, encrypted close-friends stories and profile highlights, see the [Stories guide](docs/stories-nip.md).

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

## Third-party notices

iPhone photos (HEIC) are opened on the device with [libheif](https://github.com/strukturag/libheif) through [libheif-js](https://github.com/catdad-experiments/libheif-js), both under the LGPL-3.0. It ships unmodified in a file of its own that loads only when such a photo is picked.
