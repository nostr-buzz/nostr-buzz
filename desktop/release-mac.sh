#!/bin/bash
# Builds the Mac version (Apple silicon and Intel), signs and notarizes it, and adds it to the
# release of a tag: the .dmg to download and the signed update the installed apps fetch.
#
#   ./release-mac.sh desktop-v1.0.0
#
# Needs the Developer ID in the Keychain, the notary profile "nostr-buzz-notary", the update key
# ~/.tauri/nostr-buzz-updater.key and its password in the Keychain ("nostr-buzz-updater").
set -euo pipefail
cd "$(dirname "$0")"

TAG=${1:?usage: ./release-mac.sh desktop-v<version>}
VERSION=${TAG#desktop-v}
IDENTITY=${APPLE_SIGNING_IDENTITY:-$(security find-identity -v -p codesigning | sed -nE 's/.*"(Developer ID Application: [^"]+)".*/\1/p' | head -1)}
[ -n "$IDENTITY" ] || { echo "No Developer ID Application identity in the Keychain." >&2; exit 1; }
[ "$(node -p "require('./src-tauri/tauri.conf.json').version")" = "$VERSION" ] || { echo "tauri.conf.json is not version $VERSION." >&2; exit 1; }

TAURI_SIGNING_PRIVATE_KEY=$(cat ~/.tauri/nostr-buzz-updater.key)
TAURI_SIGNING_PRIVATE_KEY_PASSWORD=$(security find-generic-password -s nostr-buzz-updater -w)
export TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
APPLE_SIGNING_IDENTITY=$IDENTITY npx tauri build --target universal-apple-darwin

BUNDLE=src-tauri/target/universal-apple-darwin/release/bundle
DMG=$BUNDLE/dmg/nostr.buzz_${VERSION}_universal.dmg
xcrun notarytool submit "$DMG" --keychain-profile nostr-buzz-notary --wait
xcrun stapler staple "$DMG"

# The update gets the version in its name, so each release's files stay apart.
UPDATE=$BUNDLE/macos/nostr.buzz_${VERSION}_universal.app.tar.gz
cp "$BUNDLE/macos/nostr.buzz.app.tar.gz" "$UPDATE"
cp "$BUNDLE/macos/nostr.buzz.app.tar.gz.sig" "$UPDATE.sig"

gh release upload "$TAG" "$DMG" "$UPDATE" "$UPDATE.sig" --clobber
echo "Added the Mac version to $TAG."
