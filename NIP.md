# nostr.buzz protocol notes

nostr.buzz is a standard [NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md)
private messenger, with a small, backwards-compatible convention for the *BUZZ* feature and two custom
legacy rumor kinds for calls (`1447`, `24837`), encrypted room call rumors (`23314`) and read receipts (`9491`), which only ever appear inside
gift wraps.

## Stories

Public stories use kind `19` slides and kind `34237` sequences from the open Stories proposal. Each slide expires within 24 hours. nostr.buzz delivers close-friends slides and optional view receipts in encrypted gift wraps. A profile highlight uses kind `30079` to preserve the author's signed public slide after expiry. [Stories protocol and user guide](docs/stories-nip.md) · [Signed examples](docs/stories-examples.json) · [Upstream proposal #2386](https://github.com/nostr-protocol/nips/pull/2386)

## Messaging

| What | How |
| --- | --- |
| Chat messages | NIP-17 kind `14` rumors, sealed (kind `13`) and gift-wrapped (kind `1059`) with NIP-44 for every participant and for the sender. |
| Files & photos | NIP-17 kind `15` rumors. Files are encrypted on-device with AES-GCM before being uploaded to Blossom; `decryption-key` and `decryption-nonce` are hex encoded. |
| Photo albums | Photos sent together are separate kind `15` rumors that share an `album` tag (`["album", "<8 to 32 hex chars>"]`, up to 10 photos each). nostr.buzz draws photos of one album that follow each other as one grid; each keeps its own reactions, replies and deletion. Other clients ignore the tag and show the photos one by one. |
| Voice messages | Kind `15` rumors with an audio `file-type`, plus `duration` (seconds) and `waveform` (space-separated whole numbers from 0 to 100, about 100 of them), the field names of NIP-A0. Players draw the shape before the file is downloaded. |
| Video messages | Kind `15` rumors with a video `file-type`, plus `["video-note", "1"]` and `duration` (seconds). nostr.buzz records them square (about 480 px, up to a minute) and draws them as a circle that plays muted in a loop while on screen; a tap plays one from the start with sound. Other clients show an ordinary video. |
| Away message | A kind `14` rumor with `["t", "buzz-away"]`, sent by itself to someone who wrote while its author is away. At most one per person each time, and never as an answer to another one. |
| Send quietly | A kind `14` or `15` rumor with `["silent", "1"]`. Its notification shows without a sound, and it counts as unread like any other. The sender's app also tells the nostr.buzz push server (`silent: true` beside the gift wrap), which can't read the tag and alerts the phone apps. |
| View once | A kind `15` photo, video or audio rumor with `["view-once", "1"]`. See [View once](#view-once). |
| Live location | A kind `14` map link with `["live-location", "<end>"]`. See [Live location](#live-location). |
| Shared lists | A kind `14` text that ends in `buzz-list-v1`. See [Shared lists](#shared-lists). |
| File names | A kind `15` rumor for a document (not a photo, video or sound) carries `["filename", "<name>"]`, up to 200 characters. Readers strip control characters and fall back to the file type. |
| Forwarded | A forwarded kind `14` or `15` rumor carries `["forwarded", "1"]`. It says only that the message was passed on, never from whom. Not added in NIP-04 chats, whose tags are public. |
| Quoted reply | A kind `14` or `15` reply (it has an `e` tag) may carry `["quote", "<text>"]`, up to 500 characters: the part of the replied message it answers. Readers show it only when the replied message holds that text, and the usual reply preview otherwise. Not added in NIP-04 chats, whose tags are public. |
| Text formatting | In kind `14` text nostr.buzz reads `**bold**`, `__italic__`, `~~strike~~`, `||hidden||`, `` `code` `` and fenced code. The text itself is unchanged, so other clients show the marks as written. |
| Client | Kind `14` and `15` rumors carry the NIP-89 `["client", "nostr.buzz"]` tag inside the encryption, so only the chat sees it. nostr.buzz shows a small mark on the profile of someone whose latest message has it, and on a profile or post whose public event has it. Anyone can write the tag: it is for display, never for trust. |
| Reactions | NIP-25 kind `7` rumors inside the same gift wraps, `e` = target, `p` tags = the room's members. |
| Delete for everyone | Kind `5` rumors inside gift wraps (`e` = target, `k` = target kind). Only deletions by the original author are honored. |
| Edits | Delete + republish with the same `created_at` (as suggested by NIP-17). |
| Groups | NIP-17 rooms (author + `p` tags), up to 10 people, optional `subject` tag for the name. |
| Inbox relays | Kind `10050` (NIP-17). Falls back to NIP-65 read relays, then to the app defaults. |
| Legacy | A direct chat can use NIP-17, NIP-04 or Automatic. Automatic starts with NIP-17 and can match an incoming NIP-04 message when older-format receiving is enabled. |

### Custom emoji

Public events use case-sensitive `:shortcode:` tokens and NIP-30 `emoji` tags. The same tags on an article apply to its title, summary and Markdown prose. In enhanced chats, the kind `14` message or kind `7` reaction carries its emoji definitions inside the encrypted rumor. In basic chats, the encrypted message uses a Markdown image with the shortcode as its alt text, for example `![:wave:](https://example.org/wave.png)`. The recipient can recover both the shortcode and the image URL from the decrypted text. [NIP-30](https://github.com/nostr-protocol/nips/blob/master/30.md)

## Push notifications

No new event kinds. An optional push server (see [`push-server/`](push-server/README.md)) subscribes to
kind `1059` (and kind `4`) events `p`-tagged to a device's pubkeys and forwards each event unchanged
inside a Web Push message. The sending app also hands each outgoing gift wrap straight to the push
server (`POST /notify`), so delivery does not depend on the server being able to read the recipient's
relays (many require NIP-42 AUTH). The service worker unwraps it locally, so the server never sees keys,
senders or text. For logins without a local key (NIP-07, NIP-46) the notification only says "New message".

## Blocking

No new event kinds. Blocking uses the standard [NIP-51](https://github.com/nostr-protocol/nips/blob/master/51.md)
mute list (kind `10000`), so it is shared with the user's other devices and other clients. New blocks are
added as private items (`["p", <pubkey>]` inside the NIP-44 encrypted `content`), so nobody can see who a
user blocked. Every `p` in the list, public or private, counts as blocked. Before writing, the client
re-reads the newest list and keeps every other item (hashtags, words, threads, public mutes); a list
whose private part it cannot decrypt is never overwritten. Older NIP-04 encrypted lists (`?iv=`) are read
and rewritten with NIP-44.

Nothing from a blocked pubkey is shown or alerts: not in one-to-one chats, groups, buzzes, calls or
push notifications, and group invites they send are ignored. Messages stay stored on the device, so
unblocking brings them back.

## Disappearing messages

Uses [NIP-40](https://github.com/nostr-protocol/nips/blob/master/40.md) `expiration`. A chat's timer is
set by an ordinary kind `14` rumor that everyone in the chat receives:

```json
{
  "kind": 14,
  "content": "⏱ Disappearing messages: 1 day",
  "tags": [["p", "<member>"], ["t", "buzz-disappearing"], ["ttl", "86400"]]
}
```

`ttl` is in seconds; `"0"` turns it off. The newest such rumor in the chat, from any member, sets the
timer, so both people and all their devices agree without extra state. Other clients just show the text.
The timer rumor itself never expires. When someone has a default timer for new chats, the first message
of a new direct chat is preceded by a timer rumor (dated one second earlier), so both sides see it.

While the timer is on, every rumor sent gets `["expiration", "<created_at + ttl>"]`, and each gift wrap
(kind `1059`) carries the same tag so NIP-40 relays delete it. Clients hide messages whose expiration
has passed and delete them from local storage. This is not a security guarantee: anyone in the chat can
keep a copy, and relays without NIP-40 may keep the wraps.

## Mentions

No new tags. An @mention is a [NIP-27](https://github.com/nostr-protocol/nips/blob/master/27.md)
`nostr:npub1…` reference in the message text. No `p` tag is added, because in NIP-17 the `p` tags
decide who is in the room. A message that mentions the user alerts even in a muted chat.

## Typing indicators

While composing a one-to-one DM, the client sends a NIP-38 status rumor (kind `30315`,
`content: "typing"`, tags `["d", "typing"]` and `["p", "<recipient>"]`) sealed only for the
recipient inside a NIP-59 ephemeral gift wrap (kind `21059`). It sends at most one pulse every
three seconds. The recipient checks the authenticated sender and inner recipient and displays
the status in the open chat for up to seven seconds from the rumor timestamp. A new incoming
message supersedes the pulse. Typing signals bypass message history and push notifications.
Senders can disable sharing under Settings → Chats → Typing indicator.

## Read receipts

A read receipt is a custom rumor kind `9491`, sealed and gift-wrapped (kind `1059`) to the other person
in a one-to-one chat:

```jsonc
{
  "kind": 9491,
  "pubkey": "<reader>",
  "created_at": 1731650300,
  "tags": [
    ["p", "<the other person>"],
    ["until", "1731650000"],            // read everything up to this rumor created_at
    ["alt", "Read receipt"]
  ],
  "content": ""
}
```

- The sender's messages with `created_at <= until` are shown with two ticks.
- Sent only for chats with people the user knows, never in groups, and only if the user allows it.
- Not copied to the sender's own inbox. Clients that don't know the kind ignore it.

## View once

A photo, video or voice message each receiver can open one time: a kind `15` rumor with
`["view-once", "1"]` and an `expiration` (NIP-40) at most 14 days away, on the rumor and its wraps.
It has no preview, and can't be saved or forwarded. Opening it writes an "opened" note, a kind `9491`
rumor without `until`:

```jsonc
{
  "kind": 9491,
  "tags": [
    ["p", "<the sender of the message>"],
    ["opened", "<id of the kind 15 rumor>"],
    ["alt", "Opened a view once message"],
    ["expiration", "<the message's own>"]
  ],
  "content": ""
}
```

- The note is gift-wrapped to the reader, so their other devices close the message too, and to the
  sender unless the reader turned read receipts off or the chat is a message request. In a group it
  goes to the sender alone, not to the group.
- The reader's device then drops the file's address and key. When every receiver's note has arrived,
  the sender's app deletes the upload from its Blossom servers (BUD-02).
- This is kept by the apps, not by cryptography: another client may ignore the tag and show an
  ordinary file, the wrap stays on relays until it expires, and nothing stops a photo of the screen.

## Live location

A place that moves, shared in a one-to-one chat or a group for up to an hour. It starts as an ordinary
kind `14` message, so every client shows a map link:

```jsonc
{
  "kind": 14,
  "tags": [
    ["p", "<the other person or the group>"],
    ["live-location", "1731653600"]     // when it ends; readers cap it at an hour after created_at
  ],
  "content": "https://www.openstreetmap.org/?mlat=23.58800&mlon=58.38290#map=16/23.58800/58.38290"
}
```

Each new place is a kind `9491` rumor without `until`:

```jsonc
{
  "kind": 9491,
  "tags": [
    ["p", "<the other person or the group>"],
    ["live-location", "<id of the kind 14 rumor>"],
    ["alt", "Live location update"],
    ["expiration", "<the end>"]
  ],
  "content": "geo:23.58810,58.38310;u=12"   // RFC 5870, `u` in meters; empty when the sender stopped
}
```

- Updates go out in ephemeral gift wraps (kind `21059`): every 10 seconds at most while moving, once a
  minute while still. Every two minutes the same rumor also goes in a kind `1059` wrap, for people who
  open the chat later. All wraps carry the end as their NIP-40 `expiration`, so relays drop the way.
- An empty note ends it at once. It is stored too, and copied to the sender's other devices.
- Readers count a note only when its author wrote the kind `14` message, and only the newest one.
- Notes send no push notification. The app shares only while it is open, and a bar says so.

## Voice and video calls

New one-to-one calls use encrypted kind-23314 invitations and CORD-07 blind-broker grants.
The caller generates a 32-byte random secret. Both participants derive the ephemeral room
signing key and shared media frame key with the CORD-07 voice derivations, using
`64efb757a6306ce392d906ed200b8b4a9d2857c39680999877ed85c4f413fa32` as the channel id and epoch zero. The room public key identifies
the call. A broker verifies a kind `27235` grant signed with the room key and returns a
LiveKit token with a random participant identity. The media key stays with the participants.

The signed seal carries a kind `23314` rumor addressed to one `p` recipient.
Its content is `offer`, `answer`, `decline`, `end`, `ringing`, `busy`, `hold` or `resume`. All phases
carry the `call` tag. An offer also carries `secret` and an HTTPS `broker` origin.
nostr.buzz includes a `call-type` hint for the incoming camera prompt. Without the hint,
calls start with audio and the user may turn the camera on during the call.
Signaling travels in kind `21059` gift wraps. The offer rings for up to 45 seconds.
nostr.buzz also supports encrypted wake-up delivery and retains a call record
without the room secret for its Calls tab.

The wake-up copies (kind `1059`, expiring after 45 seconds) may carry a `ring` tag, so a device
whose account key is locked away can still show who is calling:

```jsonc
["ring", "<hex: 24-byte nonce, then ciphertext>"]
```

- Key: HKDF-SHA256 of the two people's NIP-44 conversation key, no salt, info `nostr-buzz call ring`,
  32 bytes. It is used for nothing else and opens no message.
- Cipher: XChaCha20-Poly1305. Associated data: `<recipient>:<created_at>:<expiration>` of the wrap.
- Plaintext: `["<offer|answer|decline|end>", "<call id>", <1 for video, else 0>, "<pubkey that did it>"]`.

The tag is optional: without it, or when no known key opens it, the device shows a plain message
alert. The wrap's contents stay the only source for joining the call. The Android app rings from this tag
alone: its push carries the wrap's id, times and `ring` tag, not the wrap.

### Group calls

A group of up to 33 people is called with the same kind `23314` rumors, one to each member. The call
itself is a nostr.buzz meeting, so it has no `secret` and no `broker`, and earlier clients ignore the offer.

```jsonc
{
  "kind": 23314,
  "content": "offer",
  "tags": [
    ["p", "<member>"],
    ["call", "<64 random hex chars>"],
    ["group", "<group id>"],
    ["room", "call-<24 hex chars>"],   // the meeting's name
    ["call-type", "video"]             // video calls only
  ]
}
```

- Every phase carries `room`, and `group` when a group is called. `end` goes only to those still ringing, when the caller leaves an empty call.
- A receiver rings only when it is in that group and the caller is a member too, and not when the group is muted.
- The plaintext of the `ring` tag gets the group id as its fifth item.
- The call's record is a kind `14` message in the group: `📞 Group call` (`📹` for video), a line break and the meeting's link.
- The media goes through the meeting service and is not end-to-end encrypted. The service is not told the group or its name.

### Adding people to a call

A call for two becomes a meeting in two steps. First the other person's app gets an `offer` with `room` and
`["moves", "<id of the call for two>"]`. If it is in that call with the sender, it answers, leaves the call and joins the room
without ringing. These two rumors travel only in kind `21059` wraps. An app that does not know `moves` ignores
the offer, and after 8 seconds without an answer the call stays as it was.

Then everyone who was added gets an `offer` with `room` and no `group`, each with a `call` id of its own. It
rings by the rules of a call from that person, and leaves a call record in their chat.

### Call waiting

Someone called during a call answers `ringing`, not `busy`, as long as no other call waits or is on hold. To take the
second call and keep the first, the app sends `hold` in the first, stays in its media room, and stops sending
sound and pictures. `resume` ends that. Both carry the call's `p` and `call` tags and travel only in kind `21059` wraps, to
the other person. They only change what the screen says: an app that does not know them shows the microphone as off.

### Earlier nostr.buzz clients

One-to-one calls are WebRTC connections. Only the setup travels over Nostr, sealed (kind `13`) and
gift-wrapped like any other private message. Two custom rumor kinds are used:

| Kind | Wrapped in | Purpose |
| --- | --- | --- |
| `1447` call offer | kind `1059` gift wrap | Starts a call. Stored, so it can wake a closed app through push and stays in the chat as a call record. |
| `24837` call signal | kind `21059` ephemeral gift wrap (NIP-59) | Answer, reject, hang up or busy. Only matters to apps that are open. |

```jsonc
// Call offer
{
  "kind": 1447,
  "pubkey": "<caller>",
  "created_at": 1731650000,
  "tags": [
    ["p", "<callee>"],
    ["call-id", "<uuid>"],
    ["call-type", "audio"],            // or "video"
    ["alt", "Voice call"]
  ],
  "content": "<SDP offer, with ICE candidates included>"
}

// Call signal
{
  "kind": 24837,
  "pubkey": "<sender>",
  "tags": [
    ["p", "<the other side>"],
    ["call-id", "<uuid>"],
    ["type", "answer"],                // "ringing" | "answer" | "reject" | "hangup" | "busy" | "restart" | "restart-answer"
    ["alt", "Call signal"]
  ],
  "content": "<SDP for answer, restart and restart-answer, otherwise empty>"
}
```

- Each side sends its complete session description once (no trickle ICE), so a call takes three messages.
- A call rings for 60 seconds from the offer's `created_at`. Older offers are shown as call records only.
- `ringing` tells the caller that the other device is ringing.
- `answer` and `reject` are also wrapped to the sender, so their other devices stop ringing.
- A caller who gives up before an answer also sends `hangup` in a stored kind `1059` wrap, so a closed
  app can turn its "incoming call" notification into "missed call".
- If the media path drops, the caller sends `restart` with a fresh SDP offer (ICE restart) and the callee
  replies with `restart-answer`. Clients keep trying for 30 seconds before ending the call.
- Anyone who is not blocked or muted can ring. With "Silence unknown callers" on, only people the user follows or has
  chatted with do; other calls are listed without ringing. Offers in groups are ignored.
- Calling back while a call that did not ring is still waiting answers that call instead of starting a second one.
- Clients that don't know these kinds ignore them: nothing is shown as text.
- Media flows directly between the two devices (DTLS-SRTP), or through a TURN relay when a direct
  path is not possible. A relay only forwards encrypted packets.

## BUZZ

A buzz is an ordinary NIP-17 **kind 14** chat message with a `t` tag of `buzz`:

```jsonc
{
  "kind": 14,
  "pubkey": "<sender>",
  "created_at": 1731650000,
  "tags": [
    ["p", "<recipient>"],
    ["t", "buzz"]
  ],
  "content": "BUZZ!!! 🐝"
}
```

- **Graceful degradation:** clients that don't know about buzzes simply show `BUZZ!!! 🐝` as text.
- **Receiving:** nostr.buzz shakes the app, plays the buzz sound and vibrates, only for buzzes that arrive live
  (rumor `created_at` within ~2 minutes), never for history, and only from people you follow or have replied to
  (unless the user opts in to buzzes from strangers).
- **Rate limit:** the sender's client enforces an 8-second cooldown per conversation.
- For conversations that fall back to NIP-04, the same `["t", "buzz"]` tag is placed on the kind `4` event.

### Bomb

A bomb is a louder buzz. It is the same kind 14 message with a second `t` tag of `bomb`, plus a `proof` tag that
holds the sender's supporter badge award (below) as JSON:

```jsonc
{
  "kind": 14,
  "pubkey": "<sender>",
  "created_at": 1731650000,
  "tags": [
    ["p", "<recipient>"],
    ["t", "buzz"],
    ["t", "bomb"],
    ["proof", "{\"kind\":8,\"pubkey\":\"9e890b9a…1335\",\"tags\":[[\"a\",\"30009:9e890b9a…1335:nostr-buzz-supporter\"],[\"p\",\"<sender>\"]],…}"]
  ],
  "content": "BOOM!!! 💣"
}
```

- **Graceful degradation:** the `buzz` tag stays, so apps that know buzzes but not bombs still buzz, and other
  clients show `BOOM!!! 💣` as text.
- **Proof:** a receiver lets a bomb explode only when `proof` parses to a kind `8` event that is correctly signed by
  `9e890b9a50d66676338627b6b4d695954e3a74fb3da6608660c790a81d3b1335`, has the `a` tag
  `30009:9e890b9a50d66676338627b6b4d695954e3a74fb3da6608660c790a81d3b1335:nostr-buzz-supporter` and a `p` tag equal
  to the bomb's own `pubkey`. The check is offline. A bomb without a valid proof is shown as a buzz. The proof is at
  most 2048 characters.
- **Receiving:** the same rules as a buzz (live only, people you know unless strangers are allowed). nostr.buzz
  shows a lit bomb, then an explosion over the app with a synthesized boom, strong shaking and vibration. A bomb
  that lands while another is still exploding is shown as a buzz.
- **Rate limit:** the sender's client enforces a 20-second cooldown per conversation, shared by all effects.
- For NIP-04 conversations, the `t` and `proof` tags are placed on the kind `4` event.

### Fireworks, hearts and emoji rain

More effects work exactly like a bomb: the same `buzz` tag, a second `t` tag naming the effect, the same `proof`
tag and the same rules for proof, receiving and rate limit. A message carries one effect; if several are named,
the first of `bomb`, `fireworks`, `hearts`, `rain` wins.

| `t` tag | Content | Shown |
| --- | --- | --- |
| `fireworks` | `WOOHOO!!! 🎆` | fireworks bursting over the app, with whistles, bangs and crackle |
| `hearts` | `LOVE!!! 💖` | a big heart that beats and bursts into small hearts |
| `rain` | the emoji three times | that emoji raining down the screen |

Rain names its emoji in a `rain` tag:

```jsonc
"tags": [
  ["p", "<recipient>"],
  ["t", "buzz"],
  ["t", "rain"],
  ["rain", "😂"],
  ["proof", "<the sender's supporter award, as for a bomb>"]
]
```

- The `rain` value must be exactly one emoji (one grapheme with an emoji code point, at most 16 UTF-16 code units).
  A rain without a valid emoji is shown as a buzz.

#### On a message

Any effect may be sent on a message: it then replies to it with an `e` tag holding that message's id, like a
[NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md) text reply (for NIP-04, on the kind `4` event).

```jsonc
"tags": [
  ["p", "<recipient>"],
  ["t", "buzz"],
  ["t", "hearts"],
  ["proof", "<the sender's supporter award>"],
  ["e", "<id of the message it was sent on>"]
]
```

- When that message is on screen, nostr.buzz plays the effect out of it: the big heart pops on it, rockets launch
  from it, the emoji float up out of it. Otherwise, and for a bomb, the effect plays over the whole app as usual.
- The chat shows the effect with that message quoted. Apps that don't know effects show a reply to it.

#### Supporter badge

A [NIP-58](https://github.com/nostr-protocol/nips/blob/master/58.md) badge that unlocks bombs and the other effects. The nostr.buzz push
server signs it with the same key as its zap receipts (`9e890b9a…1335`).

- **Definition:** kind `30009` with `d` = `nostr-buzz-supporter`, published by the server.
- **Issuer profile:** the server also publishes a kind `0` profile for its key (`name` = `nostr.buzz`, `bot` = `true`),
  so clients show who issued the badge instead of a bare npub.
- **Award:** kind `8` with `[["a", "30009:<issuer>:nostr-buzz-supporter"], ["p", "<supporter>"]]`, signed once
  when the supporter's zaps to `nostr.buzz@nostr.buzz` reach 200 sats in total (zap receipts with a `P` tag of the
  sender). The award is published to relays and kept by the server, so the same award is returned every time.
- **Lookup:** `GET /social/supporters/badge?pubkey=<hex>` on the push server answers
  `{ "issuer": "<hex>", "badge": "<a coordinate>", "sats": <total>, "award": <kind 8 event, once earned> }`.
  Clients fall back to the relays with `{ "kinds": [8], "authors": ["<issuer>"], "#p": ["<pubkey>"], "#a": ["<a coordinate>"] }`.

## Groups with their own npub

nostr.buzz groups are NIP-17 chats addressed to a group key instead of a list of people.
No new event kinds are used.

| Key | Who has it | Used for |
| --- | --- | --- |
| identity key | admins | the group's permanent npub; signs the group state |
| epoch key | all members | messages are gift-wrapped to its pubkey; rotated when someone is removed |

### Group state

A kind `30078` (NIP-78) event signed by the identity key:

```jsonc
{
  "kind": 30078,
  "pubkey": "<group identity pubkey>",
  "tags": [["d", "nostr-buzz-group"], ["alt", "Encrypted nostr.buzz group info"]],
  // NIP-44, conversation key between the identity key and the current epoch key
  "content": "<encrypted {name, about?, picture?, members[], more?, admins[], muted?, pinned?, channel?, slow?, topics?, roles?, former?, log?, epoch, updatedAt}>"
}
```

Clients must query it with `authors: [<group pubkey>]`. If the content can't be decrypted with any epoch key
the client holds, it looks for the new key (see [Changing the group key](#changing-the-group-key)). Without one, the user
was removed.

- `members` lists the first 200 people. `more` holds the rest, up to 500 in all: their public keys (32 bytes each) one after
  another, in base64.

- `admins`: full admins, allowed to edit this event. `roles`, `former` and `log` are for the others (see [Admin rights](#admin-rights)). New admins receive the identity key in an invite. A client only treats
  a key holder as admin while they are listed here.
- Kind `5` deletions from a listed admin remove any message in the group, not only the admin's own.
- `pinned`: message (rumor) ids pinned by admins, newest first.
- `muted`: `{ <pubkey>: <unix seconds> }`. Clients hide messages from a muted member sent at or after that
  time, and disable sending for them.
- `channel`: unix seconds. The group is a channel from that time: only admins post. Clients hide anything else
  a non-admin sends at or after it, except reactions (kind `7`) and deletions of their own events (kind `5`),
  and show non-admins a mute switch in place of the message box. Removing the field makes it a group again.
- `slow`: slow mode, the seconds (up to 3600) between two messages (kind `14` or `15`) from one member. The sender's client
  keeps the pause; admins, edits, reactions and payment receipts don't wait. Clients still show
  whatever arrives: times are written by the sender, and hiding by them would lose honest messages.
- `topics`: `[{id, name, icon?}]`, up to 30, in the order shown. Separate subjects inside the group (see [Topics](#topics)).
  `id` is 1 to 32 letters, digits, `-` or `_`; `icon` is one emoji.

### Messages

Rumors (kind `14`, `15`, `7`, `5`) carry `["p", <group pubkey>]`. They are sealed by the sender and
gift-wrapped once, to the current epoch pubkey (`["p", <epoch pubkey>]` on the kind `1059`).
Members subscribe to `{"kinds": [1059], "#p": [<epoch pubkeys>]}` on the group relays.
Messages that arrive through an epoch key after it was retired are ignored.

### Admin rights

A full admin (listed in `admins`) holds the identity key. An admin with only some rights never gets it. They are listed in
`roles`: `{ <pubkey>: [<right>, ...] }`, where a right is `delete`, `pin`, `mute`, `add` or `info` (name, description,
picture, slow mode and topics).

What an admin does is a kind `78` (NIP-78) rumor, sealed and wrapped like a message:

```jsonc
{
  "kind": 78,
  "pubkey": "<admin>",
  "tags": [["p", "<group pubkey>"], ["d", "nostr-buzz-group-action"]],
  "content": "{\"do\":\"mute\",\"who\":[\"<pubkey>\"]}"
}
```

| `do` | Right | Other fields |
| --- | --- | --- |
| `mute`, `unmute` | `mute` | `who`; admins can't be muted |
| `pin`, `unpin` | `pin` | `id` of the message |
| `info` | `info` | `name`, `about`, `picture`, `slow`: only what changed, empty (or `0`) to clear |
| `topics` | `info` | `topics`: the whole new list |
| `add` | `add` | `who` |
| `remove`, `role`, `channel`, `link` | full admins | `who`, `rights` (`"all"` or a list), `on` |

- From someone in `roles`, clients apply the action on top of the state when that person has the right, and ignore it otherwise.
- From a full admin it is only a record: the change is already in the state they signed.
- A full admin's client writes applied actions into the next state it signs. `log` says which ones are in it:
  `{ from, done }`, where actions up to the time `from`, and those whose id starts with an entry of `done` (12 characters),
  are not applied again. When someone's rights change, `from` is set to that time, so older actions gain nothing.
- `former`: `{ <pubkey>: { at, delete? } }` for people who lost rights. What they did up to `at` stays valid.
- Deleting other people's messages stays a kind `5`, from a full admin or someone with `delete`.

These messages, joins and deletions together are the group log. A person who was a full admin still knows the identity key
afterwards; clients stop accepting them because they are no longer listed, but only a new group changes the key itself.

### Topics

A kind `14` or `15` rumor that belongs to a topic carries `["topic", "<topic id>"]`. The tag is inside the encryption, so
relays see neither the topics nor which one a message is in.

- A message without the tag, or with an id the state doesn't list, is in General. Deleting a topic moves its messages there.
- A reply without the tag belongs to the topic of the message it answers.
- Reactions and deletions need no tag: they follow the message they point at.
- Clients that don't know topics show one conversation with every message.

nostr.buzz keeps a read position per topic. The room name behind it is `<group pubkey>/<topic id>` (`<group pubkey>/` for
General); reading the whole group uses `<group pubkey>`.

### Invites

Keys are delivered as a normal NIP-17 chat message (kind `14`) to each member:

```jsonc
["t", "buzz-group-invite"],
["group", "<group pubkey>"],
["group-name", "<name>"],
["group-key", "<epoch secret, hex>"],
["group-admin-key", "<identity secret, hex>"], // admins only
["relay", "wss://..."]
```

Other clients show the invite text. Admins also send themselves an invite with the admin key as a backup,
so groups come back on a new device from DM history.

### Changing the group key

Removing someone, or resetting the links, makes a new epoch key. The identity key signs it to everyone still in the group in
up to five kind `30078` events, `d` = `nostr-buzz-group-keys/<n>` from `0`, all with the same `created_at`:

```json
{"v":1,"epoch":"<new epoch pubkey>","slots":[["<hint>","<NIP-44>"]]}
```

- Each slot is the new epoch secret (hex), encrypted from the identity key to one member. An event has at most 200 slots, in
  random order. Noise fills them up to a multiple of 50 in all, so the number of members is not told.
- `<hint>` is the first two hex digits of `sha256("nostr-buzz-group-keys/|<group pubkey>|<member pubkey>")`, so a signer
  tries only a slot or two. It fits one key in 256.
- Only events with the newest `created_at` count, and an opened secret must belong to `epoch`.
- They are published before the state is encrypted for the new key. In groups of up to 50, members also get an invite.

### Invite links

Any member can share `https://nostr.buzz/join/<group npub>#k=<epoch secret>&n=<name>&r=<relay>`.
The key is in the URL fragment, so it is never sent to a server. Whoever opens it gets the current epoch
key and posts a kind `14` message with `["t", "buzz-group-join"]` into the group. Clients count people who
joined through the current epoch as members; admins also add them to the encrypted member list.
Admins can reset links by rotating the epoch key (current members get the new key as above).

## Private payment requests

In a one-to-one chat, the request is a regular encrypted text message. The first line contains
`lightning:<BOLT11>`, followed optionally by a blank line and a note. The amount and expiration
come from the signed mainnet invoice. The request uses the chat's existing NIP-17 or NIP-04 transport.

The requester can acknowledge settlement with `Payment received` followed by a newline and
`buzz-payment-v1:<request event id>:<payment hash>`. A payer can send `Payment proof` followed
by a newline and `buzz-payment-v1:<request event id>:<payment hash>:<preimage>`.
Both forms stay inside the encrypted chat. Clients match the original request and payment hash,
verify the author's identity for an acknowledgement, and verify the preimage for a proof.

### Split bills

In a group chat, a split is an encrypted text message whose first line is readable by other apps
(`Split bill: <share> sats each`), an optional second line is the note, and the last line is
`buzz-split-v1:<share sats>:<total sats>:<member pubkey>,<member pubkey>,...`. Members pay their
share to the requester's Lightning address (LNURL-pay from the requester's kind 0 profile) and send
`Split paid` + newline + `buzz-split-paid-v1:<split message id>:<bolt11>:<preimage>`. A share counts as
paid when its author is a listed member, the invoice is for exactly the share and the preimage hashes
to its payment hash. The requester can send `Split marked paid` + newline +
`buzz-split-mark-v1:<split message id>:<member pubkey>`; only the requester's mark counts.

## Chat polls

In any chat or group, a poll is an encrypted text message that other apps show as a readable list:
the first line is `📊 <question>`, then one line per answer starting with its keycap
(`1️⃣ ` to `🔟 `, two to ten answers in order), and the last line is `buzz-poll-v1:single` or
`buzz-poll-v1:multi`. That line can go on with `:end=<unix seconds>`, the closing time, and then
`:quiz=<code>`, which makes it a quiz. A vote is the chat's own encrypted reaction to the poll with the answer's keycap,
so voting adds no messages. With `single`, only a voter's latest keycap counts, and clients remove the
voter's earlier keycap reaction when they change their vote. With `multi`, each keycap counts.

A vote whose `created_at` is at or after the closing time does not count. A quiz is always `single`, and
only a voter's first keycap counts. Its code is the first 16 hex characters of the SHA-256 of
`<place from 0>` + newline + `<question>` + newline + `<answer>` for the right answer. It keeps the
answer out of sight in apps that show the text, but it is not a secret: clients show the right answer
only after the reader has answered or the quiz has closed.

## Shared lists

In any chat, group or Saved messages, a list is an encrypted kind `14` text that other apps show as
readable lines: `📝 <title>`, then up to 100 items, each `☐ <text>` or `☑ <text>` (ticked), and the
last line `buzz-list-v1`. An item's id is its place in that text, from `0`.

Everyone who may write in the chat can change it. A change is a kind `9491` rumor without `until`:

```jsonc
{
  "kind": 9491,
  "tags": [
    ["p", "<everyone in the chat, or the group>"],
    ["shared-list", "<id of the kind 14 rumor>"],
    ["item", "0", "done", "Milk"],              // ticked; its author is who ticked it
    ["item", "3f9a0c21b7de", "open", "Eggs"],   // no tick, or a new item with an id of its own
    ["item", "1", "gone", "Bread"],             // taken off the list
    ["alt", "Shared list update"],
    ["expiration", "<the list's own, if it has one>"]
  ],
  "content": ""
}
```

- Ids are 1 to 16 characters of `0-9a-z`. Each tag says all there is about its item, and the newest
  note (`created_at`, then id) that names an item counts. A writer dates its note later than the
  newest one it has seen for the list.
- Notes go in kind `1059` wraps like messages, and send no push notification.
- Readers drop a note from someone whose messages they would not show in that chat.

## Badges

No new event kinds. Badges follow [NIP-58](https://github.com/nostr-protocol/nips/blob/master/58.md).

| What | How |
| --- | --- |
| Make or edit a badge | Kind `30009` with `d`, `name`, optional `description`, `image` (1024x1024) and `thumb` (256x256), and a NIP-31 `alt`. Editing republishes with the same `d`. |
| Award | Kind `8` with one `a` tag for the badge and a `p` tag per person. Only an award signed by the badge's own issuer is accepted. |
| Show on a profile | Kind `10008`: ordered `a` + `e` pairs (badge, award). The older kind `30008` with `d` = `profile_badges` is read, and kept in step when the person already has one. Other tags in either list (badge sets) are kept. |
| Delete a badge | Kind `5` with the badge's `a` and `e` tags. |

A badge is read only from its issuer (`authors` filter), and a profile shows a badge only when the award names that person and was signed by the issuer.

The profile shows the first badges of that list, in order, and a showcase with all of them.

## Zap splits

No new event kinds. A new post (kind `1` or poll kind `1068`) can share its zaps following
[NIP-57 Appendix G](https://github.com/nostr-protocol/nips/blob/master/57.md#appendix-g-zap-tag-on-other-events):
one `["zap", <pubkey>, <relay>, <weight>]` tag per person, with a weight from 1 to 10 and at most
8 people. The relay is one that holds profiles.

Zapping such a post looks up every person's Lightning address first, then pays each one their
part of the amount (whole sats, the remainder to the largest fractions) in turn. Each part is its
own kind `9734` zap request with `p` = that person and the post's `e` and `k` tags. A person
without a reachable wallet is left out and their part goes to the others.

## Follow packs

No new event kinds. Follow packs are [NIP-51](https://github.com/nostr-protocol/nips/blob/master/51.md)
starter packs: kind `39089` with `d`, `title`, optional `description` and `image`, and a `p` tag per
person. Media starter packs (kind `39092`) are shown the same way. Packs made here are kind `39089`.

A pack is opened at its `naddr`, read only from its author. Follow all adds every person not yet
followed to the kind `3` list in one event, keeping everything else in it. Suggested packs leave out
packs by blocked people and packs with a `content-warning` tag or an adult title.

## Spam filter

No new event kinds. Someone is inside your network when you follow them or someone you follow
does (their kind `3` list has a `p` tag for them). Only the people on screen are asked about: one
request names up to 20 of them in `#p`, with your follows as `authors`. Answers are kept on the
device. Replies, mentions and message requests from people outside are folded away and can be
shown. With fewer than 5 follows the filter is off.

## Audio rooms

No new event kinds. An audio room is listed as a [NIP-53](https://github.com/nostr-protocol/nips/blob/master/53.md)
meeting space (kind `30312`) with `d` = the room's slug, `room` = its topic, `status` = `open` (or `closed`
once it ends), `service` = `https://nostr.buzz/rooms/<slug>`, a `["p", <host>, "", "Host"]` tag and an `alt`
tag. The host's app republishes the listing every 20 minutes while the room runs; a listing older than an
hour is treated as over. A listing is only a pointer: before showing it, the app asks the meeting service
whether the room runs, is an audio room and belongs to the listing's author, and takes the topic from there.

Sound goes through the meeting service (LiveKit). The service, not the client, decides who may speak:
listeners join without permission to publish, and the host moves people on and off stage. Each person's
role travels in their LiveKit metadata as `{"host":bool,"speaker":bool,"pubkey":"<hex>"}`, where `pubkey`
is present only when the join was signed by that key (NIP-98). A raised hand is a reliable LiveKit data
message on topic `hand` with the JSON body `{"up":true}` or `{"up":false}`; people resend it when someone
new joins.

## Trust scores

No new event kinds; the app only reads [NIP-85](https://github.com/nostr-protocol/nips/blob/master/85.md)
assertions. It takes the first `["30382:rank", <service key>, <relay>]` tag in the user's kind `10040` list
(public tags only; a `wss://` relay is required). Without one it uses NosFabrica's Brainstorm assistant,
`78ed0837eba0ba244384195ce41d2a21575476a8e99e43f02d6e9729860e29e6` on `wss://nip85.brainstorm.world/`.
Scores are kind `30382` events with `authors` = the service key and `#d` = the subject, asked for in batches
of up to 100; the `rank` tag (an integer 0 to 100) is shown, with `followers`, `reporters`, `muters` and
`hops` as details. A rank is that provider's point of view, not a fact about the person, and nothing is
shown when there is no valid assertion.

## Custom feeds

No new event kinds. Home can show feeds made by [NIP-90](https://github.com/nostr-protocol/nips/blob/master/90.md)
content discovery services. The list of services is the kind `31990`
([NIP-89](https://github.com/nostr-protocol/nips/blob/master/89.md)) announcements with a `k` tag of `5300`,
read only from keys that published a kind `6300` result in the last 7 days (anyone can announce; a service
that answers is alive), and only free ones (the announcement's content has no `amount`, or `free` or `0`).
The relays are `wss://relay.damus.io`, `wss://nos.lol` and `wss://relay.primal.net`.

To get a feed the app publishes a kind `5300` job request, `content` empty, with `["p", <service>]`,
`["relays", ...those relays]` and an `alt` tag, signed by a new random key each time, so asking needs no
login and links nothing to the person. Only a personalized service (`"personalized": true`) also gets
`["param", "user", <the user's pubkey>]`. The app waits up to 25 seconds for a kind `6300` result or a kind
`7000` feedback (`payment-required` or `error`) from the service's own key that tags the request with `e`,
and shows the `["e", <id>]` entries of the result's JSON content in order: notes, polls, zap goals and
articles, at most 200, with the usual blocks, mutes and spam filter. The feeds a person adds (at most 8,
each its address `31990:<pubkey>:<d>` and name) are kept with the synced settings below.

## Creator subscriptions

No new event kinds. Monthly subscriptions follow the draft "recurring subscriptions" NIP-88
([nostr-protocol/nips#866](https://github.com/nostr-protocol/nips/pull/866)), whose kinds other apps
already publish:

- A creator's tier is kind `37001` (addressable): `["d", "nostr.buzz-monthly"]`, an optional `title`,
  `["amount", "<msats>", "msats", "monthly"]`, a `perk` tag per perk, an `alt` tag, and the description
  in `content`. Tiers from other apps are read too when their price is monthly in msats or sats (also
  `["amount", "<sats>", "monthly"]`); other currencies and schedules are left out. Turning a tier off is
  a [NIP-09](https://github.com/nostr-protocol/nips/blob/master/09.md) deletion with its `e` and `a`.
- A subscription is kind `7001` from the subscriber: `["p", <creator>]`, `["e", <tier id>]`,
  `["a", <tier address>]`, `["event", <the tier event as JSON>]`, the same `amount` tag and an `alt`.
- Each month is paid with a [NIP-57](https://github.com/nostr-protocol/nips/blob/master/57.md) zap to
  the creator whose request has `["e", <subscription id>]` and `["k", "7001"]`. A receipt counts only
  from the creator's own zap service (its `nostrPubkey`), with the invoice committed to the request and
  at least the subscription's price. The price is the one in the creator's signed tier copy, and never
  less than the tier's current price unless the tier changed after the subscription started.
- Each counted payment adds 30 days, from when it was paid or when the paid time before it ends,
  whichever is later. Stopping is kind `7002` from the subscriber with `p`, `e` (the subscription) and
  `a`; the paid time stays until it ends.

The app renews a subscription itself a day before its paid time ends, from the connected wallet while
the app is open, when "Renew automatically" is on (synced below). One unpaid for over a week waits for
the person.

Posts for subscribers are kind `1` rumors with `["a", <tier address>]`, sealed and gift wrapped
([NIP-59](https://github.com/nostr-protocol/nips/blob/master/59.md)) to each paid-up subscriber and to
the creator, at most 500, each sent to that person's
[NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md) inbox relays. The wrap has a
`["k", "1"]` hint so chat inboxes and the push server skip it. A post only opens if the seal's signer
wrote it and it names one of their own tiers. Nothing in them is shared, replied to or reposted
publicly.

## Settings sync

No new event kinds. The app keeps the account's chat settings (sounds, receipts, typing, spam filter,
trust scores, quick zap, the custom feeds on Home, automatic renewal of subscriptions and the like,
never device permissions) and its
muted, pinned, archived and starred chats in one [NIP-78](https://github.com/nostr-protocol/nips/blob/master/78.md) event: kind
`30078`, `d` = `nostr.buzz/settings`, an `alt` tag, and `content` encrypted with
[NIP-44](https://github.com/nostr-protocol/nips/blob/master/44.md) to the author's own key. The
decrypted JSON is `{"v":1,"fields":{"<part>":{"at":<ms>,"value":...}}}` with the parts `settings`,
`muted`, `pinned`, `archived` (chat ids), `mutedUntil` (chat id to the unix second a timed mute ends), `starred` and
`pinnedMessages` (message id to unix seconds; the pins of direct chats, which only their owner sees) and `invite` (the code in the account's
[invite links](#invite-links)) and `replies` (saved replies: up to 30 of `{"id":"...","text":"..."}`, 500 characters each) and `alerts` (chat id to `{"tone":"pop|chime|ding|drop|none","mentions":true}`, either one optional). Each device
takes a part when its `at` is newer than its own, so changes to different parts on different
devices all survive. Only the author's own event is read (`authors` = the user).

## Invite links

No new event kinds. An invite is `https://nostr.buzz/invite/<npub>#k=<code>`: the code is 32 hex digits, made on the
inviter's device and kept with the synced settings above. It sits in the fragment, so no server sees it.

Whoever accepts follows the inviter (kind `3`) and sends a [NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md)
chat message (kind `14`, content `👋 Invite accepted`) with two more tags inside the encryption:

```json
[["t", "buzz-invite-accepted"], ["invite-code", "<code>"]]
```

A one-to-one chat holding an answer with the account's current code is not a message request. Without the code, or with an
older one, it is a request like any stranger's. The code proves only that its sender had the link.

## Recovery with friends

No new event kinds. A key is split with Shamir's secret sharing over GF(2^8) into one piece for each of 3 to 7 friends,
and any `need` of them (2 or more, always fewer than all) make the key again. The account publishes one NIP-78 event:
kind `30078`, `d` = `nostr.buzz/recovery`, an `alt` tag, and this JSON in `content`:

```json
{"v":1,"slots":[["<hint>","<NIP-44>"]],"mine":"<NIP-44>"}
```

- `slots` always has seven entries, in random order. Each is a piece encrypted from the account to one friend. The ones
  left over are noise of the same length, so neither the friends nor their number is told.
- `<hint>` is the first hex digit of `sha256("nostr.buzz/recovery|<account pubkey>|<friend pubkey>")` (random for
  noise). It fits one key in 16, and spares a friend's signer from trying every slot.
- An opened slot is `{"v":1,"set":"<16 hex>","need":<n>,"piece":"<base64, 33 bytes>"}`. The last byte of a piece is its
  place. Pieces with different `set` values never fit together, so a new event makes unused old pieces worthless to
  friends who read the newest event.
- `mine` is `{"friends":[...],"need":<n>,"set":"..."}`, encrypted by the account to itself.
- Empty `content` means recovery is off.

**Asking.** The person without the key makes a throwaway key and sends their friends
`https://nostr.buzz/recover/<npub>#r=<throwaway pubkey>`. Both sides show eight digits: PBKDF2-SHA-256 of the throwaway
pubkey (hex), salt `nostr.buzz/recovery|<account pubkey>`, 300,000 rounds, 64 bits, big-endian, modulo 10^8. Friends must
hear the digits from the person themselves.

**Answering.** The friend sends the opened slot, unchanged, as a kind `14` message with the tag
`["t","buzz-recovery-piece"]`, sealed and gift wrapped (NIP-59) to the throwaway key. Joined pieces count only when they make the key
of the account asked for.

Two chat messages (kind `14`, tag `["t","buzz-recovery"]`) go with it: `["recovery","chosen"]` to a new recovery friend,
and `["recovery","helped"]` to the account before a piece is sent, so an owner who still has the key learns of a theft.

## Music sync

No new event kinds. Liked songs and private playlists go to the account's other devices in one to 32
NIP-78 events: kind `30078`, `d` = `nostr.buzz/music/<n>` from `0`, an `alt` tag, and `content` encrypted
with NIP-44 to the author's own key. Songs from files and what was played last are never in them.
The decrypted JSON is `{"v":1,"of":<parts>,"entries":[[<id>,<at in ms>,<value or null>]]}`:

| Id | Value |
| --- | --- |
| `l\|<song>` a liked song | `{"p":<place>,"t":<track>}`, the lower place first |
| `p\|<playlist>` a playlist | `{"name":...,"made":<ms>}` |
| `s\|<playlist>\|<song>` a song in it | as a liked song |

`null` means removed. For each id the entry with the newer `at` wins, wherever it is found. An entry is in
part `fnv1a32(id) mod of`; `of` is a power of two that only grows, so that no part gets too big for relays.
A device that can't read a part writes none.

## Nicknames and notes

No new event kinds. The user's own names for people, and notes about them, go to the account's other devices in up to
eight NIP-78 events: kind `30078`, `d` = `nostr.buzz/people/<n>` from `0` to `7`, an `alt` tag, and `content` encrypted
with NIP-44 to the author's own key. They are never in the contact list (kind `3`), whose petnames are public.
The decrypted JSON is `{"v":1,"people":{"<pubkey>":{"at":<ms>,"name":"...","note":"...","checked":<ms>}}}`, with `name` (60 characters)
and `note` (500) left out when empty, and `checked` only after a contact check (below). A person is in the event whose `n` is the last byte of their pubkey modulo 8.
For each person the entry with the newer `at` wins; one with no name, note or check was removed, and is kept for a year.
An event a device can't read is never written over.

## Contact check

No events. Two people compare a code to be sure that each has the other's real key. It is the SHA-256 of
`buzz-check-v1` + newline + the two hex pubkeys in ascending order, joined by a newline, read as a big-endian number
modulo 10^60 and written as 60 digits (padded with zeros) in groups of five. The QR code holds `buzz-check-v1:<60 digits>`.
That a person was checked is only saved with the user's own notes above.

## Combs (game)

A free game for 2 to 4 people, started from a chat (chess, below, is played the same way). Every step is a public, signed kind `8193` event
(regular), so anyone can replay a game and check who won. All events carry an `alt` tag and are
published to `wss://relay.damus.io`, `wss://nos.lol`, `wss://relay.primal.net` and `wss://relay.ditto.pub`.

The board is a hexagon of hexagonal cells in axial coordinates: radius `1` (7 cells, 30 walls) for two
players and radius `2` (19 cells, 72 walls) for three or four. Cells are listed row by row (`r` from
`-radius`, then `q`), and walls are numbered in the order they are first met going through the cells
and their six directions `(1,0) (1,-1) (0,-1) (-1,0) (-1,1) (0,1)`. Players take turns drawing one wall;
whoever draws the last wall of a cell owns it and goes again. When every wall is drawn, the most cells
among the players still in the game wins (ties share the win).

| Event | Tags |
| --- | --- |
| Start (signed by the first player) | `["game","combs-v1"]`, `["size","1"\|"2"]`, one `p` per player in turn order (2 to 4, the author first) |
| Join | `["e",<start id>]`, `["action","join"]`. The game starts once every player has joined. |
| Move | `["e",<start id>]`, `["action","edge"]`, `["edge",<wall>]`, `["prev",<previous step id or the start id>]`, `["n",<step number from 1>]` |
| Leave | as a move, with `["action","resign"]`; any player still in the game, at any time |
| Skip | as a move, with `["action","timeout"]` and `["p",<stuck player>]`; another player, when the one whose turn it is has not moved for 24 hours. The stuck player leaves. |

Steps form a chain through `prev` and `n`. Clients replay the longest valid chain from the start (ties go
to the lower event id at the first fork) and ignore anything that is not signed by a player or breaks the
rules. When one player is left, they win.

The chat gets an ordinary text message: a readable line, then `buzz-game-v1:<start id>` as its last line.

**Points.** The nostr.buzz server (`POST https://push.nostr.buzz/games/award` with `{"game":<start id>}`)
replays a finished game and awards each winner 10 points, and each loser who zapped a winner (a NIP-57
zap with `["e",<start id>]` and `p` = the winner, receipt signed by the winner's own Lightning service)
1 point per 21 sats, up to 10. Points need the other side to have a trust rank of at least 10 (NIP-85,
Brainstorm), at least 4 walls drawn when a game ended by leaving, and count at most 3 times a day for the
same two people. Totals are published as [NIP-85](https://github.com/nostr-protocol/nips/blob/master/85.md)
kind `30382` assertions (`d` = player, `game_points`, `game_wins`) by the server's games key, which
signs a kind `0` named "nostr.buzz games".

### Chess

Chess for two uses the same kind `8193`, relays, chain of steps (`prev`, `n`), join, leave and skip
events as Combs, with these differences:

| Event | Tags |
| --- | --- |
| Start (signed by the first player) | `["game","chess-v1"]`, two `p` tags (the author first) |
| Move | `["e",<start id>]`, `["action","move"]`, `["move",<from><to>[q\|r\|b\|n]]` (for example `e2e4`, `e7e8q`; the letter only when a pawn is promoted), `prev`, `n` |
| Draw | as a move, with `["action","draw"]`: an offer, or, when the other player's offer is open, its acceptance. Any move takes an offer back. A player can't answer their own offer. |

White is the first player when the last hex digit of the start event id is even, otherwise the second.
The game ends by checkmate (the mover wins), or as a draw by stalemate, not enough pieces to mate,
the same position (pieces, side to move, castling rights, en passant square) for the third time,
100 moves by either side without a capture or pawn move, or agreement. After a draw both players
count as winners and nobody earns win points. A game that ended by leaving or skipping earns points
only after 8 moves (each side's counted).

The chat message is the same, with `♟️ Let's play chess on nostr.buzz` as its readable line.

### Dice games: Snakes and Ladders, Ludo, backgammon

This app now offers only backgammon of these three: it neither starts nor shows games of Snakes and
Ladders or Ludo. Their rules stay below for the points server and for other clients.

These use the same kind `8193`, relays, chain of steps, leave and skip events. The dice need no
referee. Before the game every player picks a random 64-hex seed and hashes it (SHA-256 of the hex
text) 400 times. The last value is the player's `commit`; each move then shows the value one hash
earlier (`r`), so anyone can hash it once and see it matches the value that player showed before.

| Event | Tags |
| --- | --- |
| Start | `["game","snakes-v1"\|"ludo-v1"\|"backgammon-v1"]`, one `p` per player (2 to 4; backgammon 2; the author first), `["commit",<hex>]`, `["seed",<the seed, NIP-44 encrypted to the author>]` |
| Join | `["e",<start id>]`, `["action","join"]`, `commit`, `seed` |
| Move | `["e",<start id>]`, `["action","move"]`, `["m",<move>]`, `["r",<next chain value>]`, `prev`, `n` |

The first player always moves first. Their first step carries one `["j",<join event id>]` per other
player, which fixes whose join (and commit) counts; later joins are ignored.

The dice of a move are read from `sha256("<start id>:<n>:<r>:<others>")`, where `others` is the latest
value shown by every player in turn order joined by `:` (their commit until they have moved, empty
for the mover). Each byte below 252 gives one die, `byte % 6 + 1`; other bytes are skipped. A mover
can't change their dice (the chain was fixed before the game) and can't know them before the others
have moved.

- **Snakes and Ladders** (`m` empty): one die. Squares 1 to 100; ladders `3→22 8→30 15→44 27→56 38→59
  50→69 63→82 72→91`, snakes `17→5 34→12 48→29 58→37 67→46 79→41 88→53 94→71 99→61`. Reaching or
  passing 100 wins. A 6 rolls again.
- **Ludo** (`m` = `0`, `1` or `pass`): one die, two pieces each. A track of 52 squares; seats start
  13 squares apart (two players sit opposite). A piece leaves base with a 6, goes 51 squares round,
  then 5 squares of its own, and is home at 56 (exact roll). Landing on another player's piece sends
  it back to base, except on the safe squares `0 8 13 21 26 34 39 47`. `pass` only when no piece can
  move. A 6 rolls again. The first with both pieces home wins.
- **Backgammon** (`m` = `from/to` pairs joined by `,`, empty when nothing can be played): two dice,
  a double plays four times. Points are counted by the mover from 24 down to 1, `25` is the bar and
  `0` is off. The usual rules: enter from the bar first, as many dice as possible must be played, the
  higher one when only one can be, bearing off once all fifteen are in the home board. The first to
  bear off all fifteen wins. There is no doubling cube.

### Hokm

Hokm for four (`["game","hokm-v1"]`, four `p` tags; players 1 and 3 against 2 and 4) needs hidden
cards, so the nostr.buzz games key deals. Cards are written rank then suit (`2`-`9 T J Q K A`, `S H D C`).
The ruler (hakem) is the player at `last hex digit of the start id % 4`.

| Event | Tags |
| --- | --- |
| Join | `["e",<start id>]`, `["action","join"]` |
| Deal (games key) | `["e",<start id>]`, `["action","deal"]`, `["deck",<sha256("<52 cards joined by ,>:<salt>")>]`, one `["hand",<player>,<cards, NIP-44 encrypted to the player>]` each: 13 cards, but only the first 5 for the ruler |
| Trump (ruler) | `["action","trump"]`, `["suit",<S\|H\|D\|C>]`, `prev`, `n` |
| Rest (games key) | `["action","deal2"]`, `["hand",<ruler>,<the other 8 cards>]` |
| Play | `["action","play"]`, `["card",<card>]`, `prev`, `n` |
| Reveal (games key) | `["action","reveal"]`, `["cards",<the deck>]`, `["salt",<salt>]`, `["last",<final step id>]` |

Player `i` holds cards `13i` to `13i + 12` of the deck. The ruler leads the first trick, the winner
of a trick leads the next, the suit led must be followed when held, and the highest trump (or else
the highest card of the suit led) wins. The first team to 7 tricks wins. Leaving or being skipped
loses the game for the team.

The reveal closes the game at the step it names. Everyone then checks the deck against the `deck`
hash and every card played against the hands: a player who played a card they did not hold, or did
not follow suit, loses the game for their team. The server is trusted not to tell anyone the cards
during the game; it can't change them afterwards.

Clients ask for the dealer's events with `POST https://push.nostr.buzz/games/deal` (`{"game":<start id>}`,
answer `dealt`: the events, also published to the game relays) and read its key from
`GET https://push.nostr.buzz/games/key`.

Points for all of these follow the Combs rules; a game that ended by leaving or skipping counts after 8 steps.

### Prize

The start event of any game may carry `["prize","<sats>"]` (a whole number from 1 to 1000000): what
its maker asks the losing side to zap the winners when the game ends. It is a promise among
friends, not a rule: nothing is held or checked, and a game is complete whether or not it is paid.
Clients show the amount, and at the end offer each loser a zap of their part (the prize split
among the losers, each part split among the winners).

### Game chat

While a game lasts, its players can talk in a chat that belongs to that game alone. A message is
a regular event of kind `8194`, signed by its author, with the text NIP-44 encrypted to one other
player. For a game of more than two there is one event for each other player, sharing an `m` mark:

```json
{
  "kind": 8194,
  "content": "<NIP-44 encrypted text, at most 1000 characters>",
  "tags": [
    ["e", "<start id>"],
    ["p", "<the player it is for>"],
    ["m", "<16 hex characters, the same on every copy of one message>"],
    ["expiration", "<30 days from now>"],
    ["alt", "A private message in a game on nostr.buzz"]
  ]
}
```

- Events go to the game relays and are read with `{"kinds":[8194],"#e":[<start id>]}`. A client accepts
  one only when its author and its `p` are both players of that game and one of them is the reader.
  The author reads their own message from a copy made for someone else (the NIP-44 key is shared).
- Copies with the same author and `m` are one message.
- When the game ends, clients drop the chat, and each player deletes their own messages with a
  NIP-09 kind `5` event (`e` tags, `["k","8194"]`). The `expiration` tag removes whatever is left.
- These messages never appear in the ordinary chat. Who wrote to whom and when is public, as the
  game's moves already are; the text is not.
- In a game of two, a call started from the game chat is an ordinary call. While a game window is
  open, the other players may ring even if they are not followed and have no accepted chat.

A game of more than two has a call for the whole table. A player opens a room on the meeting
service (`game-<24 hex>`, closed with a random key) and invites every other player with an event
of the same kind that has a `call` tag and no `m`:

```json
{
  "kind": 8194,
  "content": "<the room's key, 32 hex characters, NIP-44 encrypted to the player>",
  "tags": [
    ["e", "<start id>"],
    ["p", "<the player it is for>"],
    ["call", "game-<24 hex>"],
    ["call-type", "video"],
    ["expiration", "<6 hours from now>"],
    ["alt", "A call in a game on nostr.buzz"]
  ]
}
```

- `call-type` is left out of a voice call. Nothing rings: the other players see the call in the
  game window and join it there, each under their own public key as their name in the room.
- With several open rooms the earliest (`created_at`, then the room's name) is the game's call.
- Whoever opened the room closes it, when they leave it empty or when the game ends, and says so
  in one event with empty content and `["e",<start id>]`, `["call",<room>,"ended"]`. It counts
  only from the author of the invitation. A room the service no longer knows is closed too.
- Sound and pictures go through the meeting service (LiveKit), not through relays.

## Mini apps

Mini apps are the `action` and `tool` Smart Widgets of
[nostr-protocol/nips#2025](https://github.com/nostr-protocol/nips/pull/2025) (kind `30033`): the
page is the URL of the event's `["button",<label>,"app",<url>]` tag, the title its `content`, the
icon its `icon` tag. No new kind is defined. Only `https` pages on another origin are opened.

The page runs in a sandboxed frame of its own origin and talks to the app with the
`smart-widget-handler` messages (`window.postMessage`, `scope: "sw-data"`). Messages are accepted
only from the frame, from the origin that was opened:

| From the page | The app does |
| --- | --- |
| `app-loaded` | Asks the user once per origin, then sends `user-metadata` (`{user: {pubkey, name, display_name, picture, banner, nip05, lud16, lud06, website}, host_origin}`). |
| `sign-event`, `sign-publish` | Shows the event to the user. On yes, signs it (and publishes it for `sign-publish`) and sends `nostr-event` (`{event, status: "success"}`); otherwise `err-msg`. Kinds `0`, `3`, `5`, `13`, `62`, `1059`, `10002`, `10050`, `22242`, `24133` and `27235` are always refused. |
| `custom-data` (a string, from a `tool`) | Puts the text in the message being written. |
| `payment-request` | Not supported yet: answers `err-msg`. |

A mini app is sent to a chat as an ordinary text message of three lines: `🧩 <title>`, the page's
URL, and `buzz-app-v1` (or `buzz-app-v1:<icon url>`).

## Buzz Connect browser pairing

The phone/computer mode exchanges short-lived application messages inside existing NIP-17 kind 14 rumors, NIP-59 kind 13 seals and kind 1059 gift wraps (NIP-44). No new event kind is allocated. All keys are disposable session device keys; signed-in Nostr identities and the DM inbox are not used. The encrypted rumor content contains `protocol: buzz-connect-webrtc-v1`, the one-time invitation `secret`, `expires`, and `signal` (`join`, `offer`, `answer`, or `decline`). Offer and answer carry SDP; a receiver verifies the gift wrap, seal signature, rumor hash, sender binding, invitation, recipient and expiry before handling it. Gift wraps carry a NIP-40 expiration tag. The host explicitly compares a pairing code and approves the guest. After connection the signaling subscription is closed. Binary file data is transmitted only over WebRTC, not in Nostr events.

## Public chats, labels and other apps

No new event kinds.

- **Public chats** follow [NIP-28](https://github.com/nostr-protocol/nips/blob/master/28.md): kind `40` makes a room, kind
  `41` from the same key renames it, kind `42` is a message with marked `e` tags. Kinds `43` and `44` hide a message or a
  person only for the account that signed them. The rooms a person keeps are in kind `10005` (NIP-51).
- **Relay groups** follow [NIP-29](https://github.com/nostr-protocol/nips/blob/master/29.md). Admins delete messages
  (`9005`), add and remove people (`9000`, `9001`), edit (`9002`), invite (`9009`) and delete the group (`9008`). An edit
  carries every tag of the relay's kind `39000`, so nothing this app doesn't show is lost. A reply is a kind `9` message
  with a `q` tag that starts with the `nostr:nevent1…` it answers.
- **Labels** follow [NIP-32](https://github.com/nostr-protocol/nips/blob/master/32.md): kind `1985` in the `ugc`
  namespace, one label per event. Only labels from the post's author, the account and people it follows are shown. A
  `content-warning` label on a post itself folds it, like the NIP-36 tag.
- **Kinds this app doesn't draw** show their `alt` text and the web apps that open them, from kind `31989`
  recommendations by the account and people it follows, then kind `31990` announcements
  ([NIP-89](https://github.com/nostr-protocol/nips/blob/master/89.md)). The `client` tag can be turned off in Settings.

## Notes on standard kinds

- **Threads (NIP-7D):** an answer meant for another answer still sits under the thread (`E` and `e` name the root), and names the answer it is meant for with a `q` tag.
- **Files (NIP-94):** kind 1063 events also carry a `name` tag with the file's own name, since upload servers name files by their hash.
- **Looks (Ditto's profile themes):** kind 16767 is the look someone's profile wears and kind 36767 one shared for others to use. Both hold three `c` tags (`["c","#rrggbb","background"]`, `"text"`, `"primary"`), optional `f` tags (`["f",<family>,<font file url>,"body" or "title"]`) and an optional `bg` tag with `url`, `mode` (`cover` or `tile`), `m` and `blurhash` entries. A kind 16767 taken from a shared look names it with `a` and its author with `p`. Fonts load only over https, up to 2 MB; colours are moved apart when text would be hard to read.
- **Profile walls (NIP-22):** a post on someone's wall is a kind 1111 comment on their profile, whose address is `0:<pubkey>:` (`A` and `a` hold it, `K` and `k` are `0`, `P` and `p` the owner). It also goes to the owner's inbox relays.
- **Profile lines:** kind 0 content may hold `fields`, up to 40 pairs `["Label", "value"]`, written as Ditto writes them. The pair alone says what a line is:
  - Song `["🎶Title", <https address>]`, photo `["📸Title", <https address>]`, video `["🎬Title", <https address>]`. The title may be left out. An `https:` address that ends like a sound, picture or video file counts too, whatever its label.
  - Email `["Email", <address>]`.
  - Wallet `["$BTC", <address>]`, with the currency's ticker in capitals. A Bitcoin line may hold a silent payment address (`sp1`).
  - Weather `["Weather", <npub of a kind 16158 station>]`.
  - Any other `https:` value is a link, and the rest is text.
- **Donations (NIP-A3):** kind 10133 holds one `["payto", <type>, <address>]` tag for each type, the type in lower case. When there are more, the first valid one counts. An address that fails its network's own check (length, prefix, checksum) is not shown and can't be saved. Other tags are kept.
- **Profile addresses (NIP-05):** the page of someone whose NIP-05 address was checked is `/<name>@<domain>`, or just `/<name>` for `<name>@nostr.buzz`; everyone else's is `/npub1…`. All open the same page. An address counts only when its site names that key and the profile names the address.
- **Profile tabs:** kind 16769 (as Ditto defines it) holds the tabs a person adds to their own profile, up to 10: one `["tab", <name>, <NIP-01 filter as JSON>]` each. In a filter `$me` stands for the profile's owner and `$follows` for everyone they follow. A `["var", "$name", "e:<id>:" or "a:<kind>:<pubkey>:<d>", <tag>]` tag names people from another list. Only the event signed by the profile's owner counts, and an empty list of people shows nothing rather than everyone.
- **Music:** kind 36787 is a song (`title`, `artist`, `url`, `["t","music"]`, optional `image`, `album`, `duration`, `released`, `explicit`, `ai_generated`) and kind 34139 a list of songs in order, one `["a","36787:<pubkey>:<d>"]` each, as Ditto, Wavlake and others use them. With the topic `album` the list is an album. A song counts only when the author named in its address signed it; a list marked `["private","true"]` is left out of listings.
- **Reports (NIP-56):** posts the reader reported leave their feeds until the report is withdrawn. A post reported by someone the reader follows is covered until asked for; reports by strangers change nothing.
- **Close people:** kind 18678 is a profile's Top 8 (up to eight `p` tags, in order) and kind 15683 the love list (`p` tags). Both are replaceable, and each keeps the tags other apps put there. In a feed's filter `$loved` stands for the love list of the feed's owner.
- **Posting streak:** kind 13473 holds `start` and `end` (Unix seconds) of the days in a row with something posted. Posts up to 36 hours apart keep it going.
- **Quick reactions:** kind 10077 lists the reactions offered first, in order: `["reaction", <emoji>]`, or `["reaction", ":<shortcode>:", <image url>, <pack address>]` for a custom one.
- **Picture shape:** kind 0 content may hold `shape`, one emoji whose outline cuts the profile picture. Anything else is ignored.
- **Color moments:** kind 3367 is a mood as three to six `["c", "#RRGGBB"]` tags, with optional `layout` (`horizontal`, `vertical`, `grid`, `star`, `checkerboard`, `diagonalStripes`) and `name`; `content` is empty or one emoji.
- **Ocarina songs (NIP-LZ):** kind 1853 is a tune of 3 to 16 `["note", <MIDI 71 to 89>, <beats>]` tags with optional `bpm` (40 to 220, 100 when absent) and `title`; `content` is empty. An `e` tag names the event it was made from, with that author in `p` and its kind in `k`; when that is another song, the tune answers it. The sound is made in the app. The staff has one line for each button of the ocarina: 74 (A), 77 (down), 81 (right), 83 (left) and 86 (up).
- **3D objects:** kind 33331 is a small 3D object written as JSON in `content`, in the "Simple Nostr Objects" format (DECK-0003 of the Cyberspace specification). Versions 1 and 2 are read: points, faces, palettes (built in, inline or a color moment), `facecolors`, all three modes, opacity, point size, glow, motion, and placed objects up to four levels deep, carried or fetched from their own author. A `face` entry after a path is ignored. An object with an `encrypted` tag is hidden or sold: it is left out of feeds and shows only its text on its own page. These are only read here.
- **Weather stations:** kind 16158 describes a station, which has a key of its own, and kind 4223 one reading (`["temp","21.4"]`, `humidity`, `pressure`, `pm25` and so on). Readings are asked for by the station's key. These are only read here.
- **Quizzes:** kind 37849 holds `title`, `dimension` (id, label), `question` (id, text), `option` (question, id, label, then `<dimension>:<points>` each), `outcome` (id, label, description, image, then `<dimension>:<min>:<max>` each) and `scoring` (`argmax`, `ranges` or `scores`). Kind 7849 is one person's result: `a`, `e` and `p` name the quiz, with `outcome` and `score` tags. The `answer` tags are added only when the person chooses so.
- **Books:** kind 33953 is a PDF or EPUB to read here. Kind 31985 is a review of a printed book: `d` is `isbn:<13 digits>`, `rating` goes from 0 to 1 and `content` is the text.
- **Letters:** kind 8211 is a letter to the one person in its `p` tag. `content` is NIP-44 encrypted JSON: `body`, `closing`, `signature`, `stickers` (`url` or `emoji`, `x`, `y`, `rotation`, `scale`) and `stationery` (`color`, `emoji`, `emojiMode`, `fontFamily`, `frame`). Who wrote to whom, and when, is public. Drawn (SVG) stickers are not shown.
- **Shared apps (webxdc):** a kind 1063 file of type `application/x-webxdc`; its `webxdc` tag names the room its players share. Kind 4932 is an update (`i` = room, `content` = the payload as JSON, optional `info`, `document`, `summary`), and kind 20932 is live data (`i` = room, `content` = base64), signed with a key made for that one opening. The push server unpacks the file after checking its `x` hash, and the app runs in a frame without an origin or network. Updates are public, and none is sent before the player agrees.
- **Pages about outside things (NIP-22, NIP-73):** comments on a book, a Wikipedia article or an archive.org item are kind 1111 with `I` and `i` set to `isbn:<13 digits>` or the page's address, and `K` and `k` set to `isbn` or `web`.
