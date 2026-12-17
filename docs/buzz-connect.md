# Buzz Connect — phone and desktop file transfers

Buzz Connect includes a private Noscat 0.10.0 SDK adapter inside the desktop app. The signed installer/update contains the native engine on macOS (universal), Windows and Linux. There is no separate installation, executable selection, PATH lookup, background daemon, runtime download or terminal command for users.

## Phone ↔ computer (iPhone, iPad, Android, desktop browser/app)

Open More → Buzz Connect on the Mac (or another computer). Choose **Create pairing QR**. On your phone, scan the one-time QR with the camera or open Nostr.buzz → More → Buzz Connect and paste the link. Choose **Join device**, compare the eight-character confirmation code on both devices, and approve on the first device. No Nostr account or separate mobile utility is required.

Once connected, either device can choose a file, and the receiver must explicitly accept it. Photos, videos and documents up to 128 MiB are supported in this browser mode. Progress is shown on each device. A transfer is marked verified only after the receiver has checked the exact byte count and SHA-256 and acknowledged success. Use Save file to download it, before leaving the page. Disconnect cancels the session, discards incomplete files and requires a fresh pairing; resumable 4 GiB files remain a feature of the separate native desktop mesh.

Privacy: the QR contains a five-minute random invitation secret and a disposable device public key in a URL fragment. NIP-59/NIP-44 private messages on the existing NIP-17 inbox relays exchange WebRTC offer/answer and approval; the user's account key is never used. ICE uses STUN to discover direct routes. File bytes go only through the reliable, encrypted WebRTC data channel, never Nostr relays, Blossom or TURN. Relays and the STUN provider may see network metadata. A direct path may fail behind restrictive NAT/firewalls; try both devices on the same Wi-Fi. Keep both pages open and screens awake. PWA/browser backgrounding and download handling are platform-dependent. Browser memory is bounded per file, so mobile mode has a lower limit.

This does not enroll the phone in the persistent Noscat mesh; the two transfer modes share a Buzz Connect entry point, but have separate pairing and protocols. On desktop use **Open desktop mesh** to access existing Noscat devices. On mobile use the website or installed Nostr.buzz PWA.

## Use the desktop mesh

1. Install or update the desktop app normally. Open More → Buzz Connect, then Start Buzz Connect.
2. Create a personal mesh on one device. Copy its pairing code to the second device. Start Buzz Connect on the second device and choose Join mesh.
3. On the first device, verify the complete requesting device key and invite it. Wait for the device roster. A member can be online but not connected.
4. On the receiving device, choose Allow receiving beside the verified sender. On the sender, choose Send file beside the destination device and pick a local file with the native file chooser.
5. Follow progress and the verified completion status. The maximum file size is 4 GiB. Cancel an outgoing transfer at any time; the SDK retains incomplete received files for resumption when the same file is sent again (partials expire after seven days). Received files are in the app's own received folder, accessible with Received files. Nothing is opened automatically.
6. Revoke receiving access or stop Buzz Connect when finished. Receiving permission is reset every time the engine starts. Transfer history is session-only.

## Build and verify

The engine is built from upstream [Noscat v0.10.0](https://github.com/Letdown2491/noscat/tree/013e491ea30aa79cebb9e1c2c9b528f362abfbce) using its pinned Cargo.lock. The build script fetches that exact commit, builds a small stdio adapter against the SDK, and disables the SDK's local HTTP services proxy in the file-only setup. The upstream MIT license is included in the installer.

Developers run `npm run dev` or `npm run build` from desktop/ to prepare the engine and launch/build the app. For a universal Mac installer, install both Rust targets and run `node build-buzz-connect.mjs --universal --test` before `npx tauri build --target universal-apple-darwin`. CI builds the native engine and tests both Rust components on all three supported desktop platforms. The release workflow builds the universal Mac binary and bundles/signs it with the app.

## Boundaries and limitations

- The hosted Nostr.buzz page can only open the local native window. No remote page can access its file picker, mesh commands, keys, events or paths. The internal adapter communicates over child-process stdin/stdout, not a network API. The engine accepts only fixed operations.
- Noscat uses a separate device key stored in the app data directory, not the signed-in account secret. It is not an OS keystore identity.
- Noscat uses encrypted device-mesh transfer (the SDK checks SHA-256 before completing). Some paths can route through another trusted mesh member. Public relays may see discovery/pairing metadata. Both devices need to be reachable, on the same LAN or through a reachable mesh member. Do not advertise reachability unless configured. A failed direct transfer is never silently sent to Blossom.
- Incoming send is denied by default; only an explicitly selected mesh member may send. Noscat groups file/chat/clipboard into one send permission; this adapter discards chat and clipboard events and never writes the OS clipboard or exposes chat. Services and terminal access are denied; no ports, services or terminals can be configured in this UI.
- Allow receiving accepts files from the selected member during that engine session, rather than prompting for every individual file. The 4 GiB cap is per file, not a disk quota; revoke access from an untrusted or misbehaving device. Files are not scanned for malware. Open received files only if trusted.
- The native mesh stays running if its window is closed. Stop or quit the app to end the process. Ordinary browsers and mobile use the separate, foreground WebRTC mode above.
- Before merge/release, verify pairing and removal, local and remote-network transfer, checksum verification, interruption/resume, cancel, permission denial and revocation, app upgrade from the initial preview, and installer contents on each desktop platform. Test on two real devices: unit tests alone cannot establish network behavior.
