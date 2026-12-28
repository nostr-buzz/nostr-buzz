# nostr.buzz for Android

A small app (a Trusted Web Activity) that opens https://nostr.buzz full screen in the phone's own Chrome, so it
always runs the released site and shares its storage, notifications, camera and microphone. `nostr:` links,
nostr.buzz links and shared text open in it. Needs Android 7.

Every release has it, signed (`.github/workflows/release.yml`):
https://github.com/nostr-buzz/nostr-buzz/releases/latest/download/nostr.buzz-android.apk To build it yourself: JDK 17, the
Android SDK (`ANDROID_HOME`) and Gradle 8.13, then `gradle assembleRelease` here.

## Calls

On Android 9 and later the app itself rings: full screen over the lock screen, with Answer and Decline, and
each call is in the phone's own call list (`Calls.java`). The call happens in the page, so answering asks to
unlock the phone.

- The push server hands the call to Google's Firebase (`push-server/fcm.js`). Google sees that a call was
  signalled to this phone; who calls stays sealed in the `ring` tag (`NIP.md`).
- The page tells the app who may ring, with a name and a call key each (`Page.java`, `src/lib/calls/phoneApp.ts`).
  The account's key never leaves the page. Chrome opens this channel only because
  `/.well-known/assetlinks.json` names the app with `use_as_origin`.
- Without the app's file, the server's key, or a caller whose app makes `ring` tags (extension and remote
  signers can't), a call arrives as a web notification, as before.
- Declining with the page closed silences this phone. The caller hears it ring until it stops by itself.
- Calling back from the phone's call list doesn't work: Android offers no way for an app like this.

To turn them on, once, in the Firebase project `nostr-buzz`:

1. Project settings > General > the Android app: save `google-services.json` in `~/nostr-buzz-android` and run
   `./setup-github.sh`, which gives it to GitHub as the variable `FIREBASE_ANDROID`.
2. Project settings > Service accounts > Generate new private key. It is a secret. Add it to the server's
   `secrets/push.env` and restart the push server: `FCM_KEY=<the output of: base64 -i <file> | tr -d '\n'>`

To build with calls yourself: `FIREBASE_ANDROID="$(cat ~/nostr-buzz-android/google-services.json)" gradle assembleRelease`.

## Before Google Play

1. A Google Play developer account, and an app there with the identifier `buzz.nostr.app`.
2. `./setup-github.sh` makes the signing key and gives it to GitHub. Back up `~/nostr-buzz-android`: without
   this key, installed apps can't be updated.
3. Upload the release's `.aab` file to a test track in Play Console.
4. Run `./setup-github.sh` again with the fingerprint of Google's signing key, then release the site. It publishes
   both fingerprints in `/.well-known/assetlinks.json`; until then the app shows the browser's address bar.
5. Play Console: declare the full-screen notifications (the app is for calls), screenshots, a privacy page's address, the content rating, the data safety form, and the rules on
   user content (the app has reports and blocking) and on payments.
