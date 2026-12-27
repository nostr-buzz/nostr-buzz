# nostr.buzz for Android

A small app (a Trusted Web Activity) that opens https://nostr.buzz full screen in the phone's own Chrome, so it
always runs the released site and shares its storage, notifications, camera and microphone. `nostr:` links,
nostr.buzz links and shared text open in it. Needs Android 7.

Every release has it, signed (`.github/workflows/release.yml`):
https://github.com/nostr-buzz/nostr-buzz/releases/latest/download/nostr.buzz-android.apk To build it yourself: JDK 17, the
Android SDK (`ANDROID_HOME`) and Gradle 8.13, then `gradle assembleRelease` here.

## Before Google Play

1. A Google Play developer account, and an app there with the identifier `buzz.nostr.app`.
2. `./setup-github.sh` makes the signing key and gives it to GitHub. Back up `~/nostr-buzz-android`: without
   this key, installed apps can't be updated.
3. Upload the release's `.aab` file to a test track in Play Console.
4. Run `./setup-github.sh` again with the fingerprint of Google's signing key, then release the site. It publishes
   both fingerprints in `/.well-known/assetlinks.json`; until then the app shows the browser's address bar.
5. Play Console: screenshots, a privacy page's address, the content rating, the data safety form, and the rules on
   user content (the app has reports and blocking) and on payments.
