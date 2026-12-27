# nostr.buzz for iPhone and iPad

A small native app around https://nostr.buzz, so it always runs the released site. `nostr:` links open in it,
the camera and microphone work, and other sites open in the browser. Needs iOS 17.

Run it: open `NostrBuzz.xcodeproj` in Xcode and choose a simulator, or

```
xcodebuild -project ios/NostrBuzz.xcodeproj -scheme NostrBuzz -sdk iphonesimulator -derivedDataPath /tmp/nostr-buzz-ios build
```

## Notifications

A web view has no Web Push, so the app has its own (`NostrBuzz/Push.swift`, `src/lib/push/native.ts`,
`push-server/apns.js`). Apple can read these, so they only say "New message", "Incoming call" and the like:
no names, no words. The server can't see who a message is from, so one from a blocked person or in a muted
chat alerts too. A call alerts once and doesn't ring like a phone call.

To turn them on, once:

1. https://developer.apple.com/account > Certificates, Identifiers & Profiles > Keys > **+**: a key with
   **Apple Push Notifications service (APNs)**, for Sandbox and Production. Download the `.p8` file (Apple gives
   it once) and keep a copy somewhere safe. Never put it in git.
2. On the server, add to `/opt/nostr-buzz/secrets/push.env`, then run `docker compose up -d push` there:

   ```
   APNS_TEAM_ID=542Y2ARGQJ
   APNS_KEY_ID=<the key's 10 characters>
   APNS_KEY=<the output of: base64 -i AuthKey_XXXXXXXXXX.p8 | tr -d '\n'>
   ```

Without them the server refuses the app's registration, and Settings says it failed.

## Before the App Store

1. In Xcode, Settings > Accounts: sign in with the Apple ID of the team in the project. Run the app on an iPhone:
   Xcode registers the identifier `buzz.nostr.app` with the Push capability.
2. **Review rules to settle first.** 4.2 (an app must be more than its website: notifications and sharing into the
   app help), 3.1.1 (Apple has refused zaps on posts in Nostr apps; tips to a person were accepted), and
   1.2 (reports, blocking and a contact for user content: the app has the first two).
3. App Store Connect: a new app with that identifier, screenshots, a privacy page's address, the age rating, and
   the encryption answer (`ITSAppUsesNonExemptEncryption` in `Info.plist` says standard encryption only: check
   that it holds for you).
4. Product > Archive > Distribute App. Start with TestFlight.
