#!/bin/bash
# Run once: makes the key that signs the Android app and gives it to GitHub, so
# every release has a signed Android app (.github/workflows/release.yml).
#
#   ./setup-github.sh
#
# Needs Java (keytool) and the GitHub CLI. The key stays in ~/nostr-buzz-android: back that folder up.
set -euo pipefail

REPO=nostr-buzz/nostr-buzz
KEEP="$HOME/nostr-buzz-android"

gh auth status > /dev/null || { echo "Sign in to GitHub first: gh auth login" >&2; exit 1; }
keytool -help > /dev/null 2>&1 || { echo "Java is missing: brew install --cask temurin" >&2; exit 1; }

mkdir -p "$KEEP"
chmod 700 "$KEEP"
if [ ! -f "$KEEP/upload.jks" ]; then
  (umask 077 && openssl rand -hex 24 > "$KEEP/password")
  keytool -genkeypair -keystore "$KEEP/upload.jks" -storetype PKCS12 -alias upload -keyalg RSA -keysize 4096 \
    -validity 10000 -dname "CN=nostr.buzz" -storepass:file "$KEEP/password"
fi
print=$(keytool -list -v -keystore "$KEEP/upload.jks" -alias upload -storepass:file "$KEEP/password" | sed -nE 's/.*SHA256: ([0-9A-F:]+)$/\1/p' | head -1)

# Google Play signs what people install with its own key, whose fingerprint must be on the site too.
echo "Play Console > nostr.buzz > Test and release > App integrity > App signing key certificate."
read -rp "Its SHA-256 fingerprint (empty if the app isn't there yet): " play

base64 -i "$KEEP/upload.jks" | gh secret set ANDROID_KEYSTORE --repo "$REPO"
gh secret set ANDROID_KEYSTORE_PASSWORD --repo "$REPO" < "$KEEP/password"
gh variable set ANDROID_CERT_SHA256 --repo "$REPO" --body "$print${play:+,$play}"
# Calls (README.md). What this file holds is public: every copy of the app has it.
if [ -f "$KEEP/google-services.json" ]; then gh variable set FIREBASE_ANDROID --repo "$REPO" < "$KEEP/google-services.json"; fi
echo "Done. The next release has the signed Android app."
