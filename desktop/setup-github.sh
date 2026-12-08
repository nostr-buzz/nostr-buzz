#!/bin/bash
# Run once, on the Mac that has the Developer ID: gives GitHub what it needs to sign and notarize
# the Mac version, so every release is built there (.github/workflows/desktop.yml).
#
#   ./setup-github.sh
#
# macOS asks to allow the export of the Developer ID's key. You then type an app-specific password
# of your Apple ID (https://account.apple.com > Sign-In and Security > App-Specific Passwords).
set -euo pipefail
cd "$(dirname "$0")"

REPO=nostr-buzz/nostr-buzz-web
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

gh auth status > /dev/null || { echo "Sign in to GitHub first: gh auth login" >&2; exit 1; }

IDENTITY=$(security find-identity -v -p codesigning | sed -nE 's/.*"(Developer ID Application: [^"]+)".*/\1/p' | head -1)
[ -n "$IDENTITY" ] || { echo "No Developer ID Application identity in the Keychain." >&2; exit 1; }
TEAM=$(sed -nE 's/.*\(([A-Z0-9]+)\)$/\1/p' <<< "$IDENTITY")
echo "Developer ID: $IDENTITY"

read -rp "Apple ID (email): " APPLE_ID
read -rsp "App-specific password: " APPLE_PASSWORD
echo
echo "Checking it with Apple..."
xcrun notarytool history --apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$TEAM" > /dev/null ||
  { echo "Apple didn't accept it. Check the Apple ID and the password, and that the latest agreement is accepted." >&2; exit 1; }

P12_PASSWORD=$(openssl rand -base64 24)
P12_PASSWORD=$P12_PASSWORD swift export-identity.swift "$IDENTITY" "$WORK/identity.p12"

set_secret() { gh secret set "$1" --repo "$REPO" > /dev/null && echo "  $1"; }
echo "Saved on GitHub:"
base64 -i "$WORK/identity.p12" | set_secret APPLE_CERTIFICATE
printf %s "$P12_PASSWORD" | set_secret APPLE_CERTIFICATE_PASSWORD
printf %s "$TEAM" | set_secret APPLE_TEAM_ID
printf %s "$APPLE_ID" | set_secret APPLE_ID
printf %s "$APPLE_PASSWORD" | set_secret APPLE_PASSWORD
echo "Done. GitHub now builds the Mac version too."
