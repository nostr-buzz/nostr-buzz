# nostr.buzz for Android

A small app with its own window (a WebView) that opens https://nostr.buzz and nothing else, so it always runs the
released site. It doesn't need Chrome: the microphone, the camera, notifications and storage belong to the app, and
Android asks for them in the app's name. `nostr:` links, nostr.buzz links and shared text open in it. Needs Android 7.

- `MainActivity.java`: the window, permissions, the Back button, and the call screen over the lock screen.
- `Page.java`: the page, and the channel between it and the app (`buzzAndroid`, only for https://nostr.buzz itself).
  Its other end is `src/lib/androidApp.ts`.
- `Files.java`: choosing, saving and sharing files. `Notices.java`: notifications.
- `CallService.java`: keeps a call's microphone and camera on behind other apps.
- `Signer.java`: login with a signer app on the phone, such as Amber (NIP-55). The key stays there; the page's half is
  `src/lib/androidSigner.ts`.

Every release has it, signed (`.github/workflows/release.yml`):
https://github.com/nostr-buzz/nostr-buzz/releases/latest/download/nostr.buzz-android.apk To build it yourself: JDK 17, the
Android SDK (`ANDROID_HOME`) and Gradle 8.13, then `gradle assembleRelease` here.

## Calls

On Android 9 and later the app itself rings: full screen over the lock screen, with Answer and Decline, and
each call is in the phone's own call list (`Calls.java`). A voice call can be answered without unlocking the phone:
a plain call screen covers the page until it is unlocked. Video calls, and all calls while the app lock is on, ask to
unlock first.

- The push server hands the call to Google's Firebase (`push-server/fcm.js`). Google sees that a call was
  signalled to this phone; who calls stays sealed in the `ring` tag (`NIP.md`).
- The page tells the app who may ring, with a name and a call key each (`Page.java`, `src/lib/calls/phoneApp.ts`).
  The account's key never leaves the page.
  Until all chats and follows are loaded, the app keeps the people it knew.
- The app tells the push server that it has a call (`Net.java`). Until then the server sends it again. The server's
  `/health` counts what became of the calls (`appCalls`), without saying whose.
- A caller whose app can't make `ring` tags (extension and remote signers) rings too, as "nostr.buzz". The page
  finds out who it is.
- `Ready.java` asks for everything a call needs in one go: notifications, microphone, camera, full screen, and
  no battery saving. Xiaomi, Oppo, Vivo, Huawei and others also need Autostart, which only the user can turn on.
- A voice call starts at the ear and a video call out loud (`CallLine.java`). The page's Speaker button changes it.
- Ringing and declining reach the caller at once, also with the page closed: the app tells the push server, and the
  caller waits there with a random code only it knows (`src/lib/calls/callReply.ts`). Someone muted or unknown is told nothing.
- Calling back from the phone's call list doesn't work: Android offers no way for an app like this.

## Notifications

A WebView has no web push, so the app gives the push server its Firebase address and the server sends through
Google (`push-server/fcm.js`). Messages say only "New message": who wrote and what stays out of Google's sight.

To turn them on, once, in the Firebase project `nostr-buzz`:

1. Project settings > General > the Android app: save `google-services.json` in `~/nostr-buzz-android` and run
   `./setup-github.sh`, which gives it to GitHub as the variable `FIREBASE_ANDROID`.
2. Project settings > Service accounts > Generate new private key. It is a secret. Add it to the server's
   `secrets/push.env` and restart the push server: `FCM_KEY=<the output of: base64 -i <file> | tr -d '\n'>`

To build with calls yourself: `FIREBASE_ANDROID="$(cat ~/nostr-buzz-android/google-services.json)" gradle assembleRelease`.

## Updates

Android updates only apps from a store, so this one does it itself (`Update.java`). The page shows that a new version
is out, and "Update" downloads it and hands it to Android, which installs only a file signed with the app's own key.
The first time, Android asks the user to allow it. Android 12 and later doesn't ask again. With the app closed, a
notification tells about the new version. Copies up to 1.0.141 can only open the download
(`src/lib/androidUpdate.ts`). `/version.json` names the newest app, and the app gives its own version in the browser
name it sends (`NostrBuzzApp/<version>`).

## Before Google Play

1. A Google Play developer account, and an app there with the identifier `buzz.nostr.app`.
2. `./setup-github.sh` makes the signing key and gives it to GitHub. Back up `~/nostr-buzz-android`: without
   this key, installed apps can't be updated.
3. Upload the release's `.aab` file to a test track in Play Console.
4. Run `./setup-github.sh` again with the fingerprint of Google's signing key, then release the site. It publishes
   both fingerprints in `/.well-known/assetlinks.json`; until then nostr.buzz links
   don't open in the app by themselves, and passkeys don't work in it.
5. Take `REQUEST_INSTALL_PACKAGES`, `UPDATE_PACKAGES_WITHOUT_USER_ACTION` and `Update.java` out of the `.aab`: Play
   forbids apps that update themselves.
6. Play Console: declare the full-screen notifications and the battery exemption (the app is for calls), screenshots, a privacy page's address, the content rating, the data safety form, and the rules on
   user content (the app has reports and blocking) and on payments.
