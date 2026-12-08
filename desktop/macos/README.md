# nostr.buzz Links for Mac

Makes `nostr:` links clicked anywhere on a Mac open in nostr.buzz: in Telegram, Mail, Notes,
other browsers and web pages.

Browsers only let websites take `web+nostr:` links, not plain `nostr:` ones, so this tiny app
does it for the whole system. macOS hands it each `nostr:` link. It opens the profile, post or
article in the installed nostr.buzz app when there is one (through `web+nostr:`, which the
installed app takes). Otherwise it opens the link on https://nostr.buzz. It has no window and
quits right away. Only public ids (`npub`, `nprofile`, `note`, `nevent`, `naddr`) are passed
on. A private key (`nsec`) is refused.

## Build

```sh
./build.sh                    # build/nostr.buzz Links.app and build/nostr-buzz-links-mac.zip
```

The plain build is signed ad hoc, which only works on the Mac that built it. For a download
that opens on any Mac, sign with a Developer ID and notarize:

```sh
SIGN_IDENTITY="Developer ID Application: …" NOTARY_PROFILE=<notarytool profile> ./build.sh
```

## Install

Move the app to Applications and open it once. It makes itself the Mac's app for Nostr links
(macOS asks first when another app has them).
