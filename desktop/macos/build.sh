#!/bin/bash
# Builds "nostr.buzz Links.app" (macOS 12 and later, Apple silicon and Intel) and a zip of it.
#
#   SIGN_IDENTITY   Developer ID to sign with. Without it the app is signed ad hoc, which is
#                   enough on the Mac that built it but not for a download.
#   NOTARY_PROFILE  notarytool keychain profile. With it the app is notarized and stapled,
#                   so it opens on any Mac without a warning.
set -euo pipefail
cd "$(dirname "$0")"

OUT=build
APP="$OUT/nostr.buzz Links.app"
ZIP="$OUT/nostr-buzz-links-mac.zip"

rm -rf "$OUT"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos12" -o "$OUT/NostrLinks-$arch" main.swift
done
lipo -create -output "$APP/Contents/MacOS/NostrLinks" "$OUT"/NostrLinks-*
rm "$OUT"/NostrLinks-*

cp Info.plist "$APP/Contents/Info.plist"
cp -R ./*.lproj "$APP/Contents/Resources/"
swift make-icon.swift ../../public/icons/icon-512.png "$OUT/AppIcon.iconset"
iconutil -c icns -o "$APP/Contents/Resources/AppIcon.icns" "$OUT/AppIcon.iconset"
rm -rf "$OUT/AppIcon.iconset"

if [ -n "${SIGN_IDENTITY:-}" ]; then
  codesign --force --options runtime --timestamp --sign "$SIGN_IDENTITY" "$APP"
else
  codesign --force --sign - "$APP"
fi
codesign --verify --strict "$APP"

ditto -c -k --keepParent "$APP" "$ZIP"
if [ -n "${NOTARY_PROFILE:-}" ]; then
  xcrun notarytool submit "$ZIP" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$APP"
  rm "$ZIP"
  ditto -c -k --keepParent "$APP" "$ZIP"
fi

echo "Built $APP"
echo "Zipped $ZIP"
