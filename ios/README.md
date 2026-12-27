# nostr.buzz for iPhone and iPad

A small native app around https://nostr.buzz, so it always runs the released site. `nostr:` links open in it,
the camera and microphone work, and other sites open in the browser. Needs iOS 17.

Run it: open `NostrBuzz.xcodeproj` in Xcode and choose a simulator, or

```
xcodebuild -project ios/NostrBuzz.xcodeproj -scheme NostrBuzz -sdk iphonesimulator -derivedDataPath /tmp/nostr-buzz-ios build
```

## Before the App Store

1. An Apple Developer account. In Xcode, Signing & Capabilities: choose its team. The identifier is `buzz.nostr.app`.
2. **Notifications.** Web Push does not reach a web view, so with the app closed nothing arrives yet. It needs an
   APNs key from that account, the Push capability, the device's token sent to the push server, and APNs sending
   in `push-server/`. The home screen version of the site has notifications today.
3. **Review rules to settle first.** 4.2 (an app must be more than its website: notifications and sharing into the
   app help), 3.1.1 (Apple has refused zaps on posts in Nostr apps; tips to a person were accepted), and
   1.2 (reports, blocking and a contact for user content: the app has the first two).
4. App Store Connect: screenshots, a privacy page's address, the age rating, and the encryption answer
   (`ITSAppUsesNonExemptEncryption` in `Info.plist` says standard encryption only: check that it holds for you).
