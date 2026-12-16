# Buzz Connect — desktop preview

Buzz Connect is an opt-in private device-mesh experiment for the existing Tauri desktop client. It uses the installed Noscat 0.10.x CLI rather than implementing a new FIPS or Marmot protocol. No new Nostr event kind, account credential export, or change to DMs and encrypted Blossom uploads is involved.

## Try locally

1. Install Noscat 0.10.x separately from the [official repository](https://github.com/Letdown2491/noscat).
2. Build the desktop application from this branch. Start the executable with `--buzz-connect` (quit any existing instance first), or open More → Buzz Connect once the matching site UI is deployed. The hosted production site is unchanged by this draft.
3. Enter an absolute path to the installed executable. Create a mesh or join using a pairing code. Start a device; at least one device must be reachable from the other members. Verify the exact device public key before inviting it.
4. List members and check connectivity. Stop the mesh before quitting or changing the executable.
5. The current preview keeps membership state in a separate Buzz Connect directory under desktop app data. It does not use the signed-in Nostr user's secret key. Noscat CLI state is stored locally; do not treat it as an encrypted OS keystore.

## Trust boundaries and limits

- The hosted webview can only open the separate, bundled local window. It never receives an executable path, CLI arguments, output, mesh identity, membership, or file-system access. All actions use a fixed argument allowlist, without a shell.
- The local window requires the user's explicit choice of an existing executable, and the preview checks the supported version before enabling operations. It does not download or install a binary. A version check does not attest the executable's integrity: install trusted upstream packages only.
- Member discovery uses Noscat's public relays; they may observe control traffic metadata. To avoid a misleading privacy guarantee, this preview rejects pairing codes containing private-relay parameters. The preview is intended for a small group of mutually trusted devices. Any member can invite and remove others.
- Incoming send, services and control are denied by default by the preview. No terminal, port forwarding, automatic acceptance, clipboard sharing, file transfer or rule editing is exposed.
- The local UI currently presents the CLI's text output, rather than a structured device roster. Running status reflects the child process, not proof of peer reachability. Closing the management window leaves the child running; Stop or quit the desktop app to end it. This preview does not install a startup service.
- This is not a web/PWA feature. An ordinary browser cannot use the native bridge.
- Before production, manually verify create, pair, join, remove, start and stop on Linux, macOS and Windows, including NAT traversal and failure, stale executable paths, wrong versions and disabled member access. Validate the desktop ACL and absence of access from the hosted origin, then run the existing site and desktop suites.

## Next milestones

1. Replace the CLI preview with a pinned, reviewed Noscat client library / native bridge, including structured member and connection events and platform-keystore-backed device identities.
2. Add explicitly authorized direct file transfers with progress, checksum and resume, and explicit Blossom fallback. Do not silently upload failed P2P transfers. Independent device keys should be bound to user identities via signed, revocable authorization before integrating with conversations.
3. Add private relays / STUN configuration, per-device permissions, revocation and audit, plus separate native mobile integration. Expose clipboard, service access and terminal capabilities only after security review with specific local opt-in and least privilege.
4. Keep remote desktop and folder synchronization separate; these are not capabilities provided by the current Noscat core.
