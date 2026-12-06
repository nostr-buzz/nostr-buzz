# Stories on nostr.buzz

A story is one author's photo, video or text slide with a viewing deadline. A public slide can be read on its own as soon as a relay returns it. Close-friends slides reach individual recipients in encrypted envelopes. Authors can keep a public slide on their profile by pinning a signed copy. The [signed examples](stories-examples.json) accompany this guide.

## Reading and publishing in the app

**Find a story.** Open Social → People. Your active stories and those of people you follow appear at the top of the page when you're signed in. The People heading and the Following and Followers tabs sit directly below the row. Your avatar comes first, followed by people with unseen slides, then people whose slides you have seen. A gold ring means at least one slide is unseen, a grey ring means all are seen, and the ring disappears when the last slide expires. Feed cards, people lists and profiles also offer story rings. The name still opens the profile. On the profile, a separate photo control opens the full avatar. An unfollowed author's public story can be discovered this way. Blocked authors are excluded. [Stories row](../src/components/social/StoryRail.tsx) · [Avatar actions](../src/components/social/StoryAvatar.tsx) · [Audience and discovery](../src/components/social/StoriesProvider.tsx)

In Messenger, a one-to-one chat row or conversation header can show a ring for a peer whose live slide is already known. This includes an encrypted slide delivered to you. Opening the chat or tapping its story ring does not add that peer to a public Stories request. Group and self-chat avatars keep their normal actions. [Chat row](../src/components/chat/ChatListItem.tsx) · [Conversation header](../src/components/chat/ConversationHeader.tsx) · [Peer avatar behavior](../src/components/social/StoryAvatar.tsx)

**Publish.** Choose **Add story**. Type on a colored background, choose a photo or video from **Gallery**, or use **Take photo** or **Record video** on a device that supports capture. Preview the attachment, add an optional caption and choose Original, Warm or Mono. Set **Expires after**. The default audience is **Public**. Choose **Close friends** to search your follows or enter an `npub`, select at least one other person, and save or publish with the displayed selection. A compatible signer is required for private delivery. If the saved list cannot be read, the composer offers a one-story selection. An interrupted publish leaves the draft available for retry. [Composer and audience controls](../src/components/social/StoryComposer.tsx)

**Watch.** Opening another person's ring starts at their first unseen slide, or their first slide if all were seen. From the Stories row on People, playback continues to the next author in the row's order at the moment you opened it. Marking a view may reorder the row while the open viewer keeps its place. Expired slides and blocked or newly unfollowed authors drop out. A ring opened directly from a card, profile or one-to-one chat plays just that author's slides. [Playback queue](../src/components/social/StoriesProvider.tsx)

The viewer shows the author, posting time and remaining lifetime. A single row tracks the current author's slides. Earlier segments are gold, the active segment fills during playback, and upcoming segments stay dim. For sequences longer than eleven slides, the row shows a window around the active slide. The position below gives the exact slide number and total. Screen readers include that position in the progress bar's description. **Previous** and **Next** can cross into another author's sequence, where the row and count start over. **Finish** closes the viewer at the end of the queue. [Viewer controls](../src/components/social/StoryViewer.tsx)

Tap a side, swipe horizontally, or use the arrow keys to navigate. In right-to-left layouts the directions reverse. Hold the slide to pause temporarily. Use **Pause** or **Play** for a lasting change, or press Space when the viewer has focus. Escape or **Close** dismisses the dialog. Focus returns to the opening control when it is still present. The dialog has accessible names, progress and position announcements, visible keyboard focus, and scrollable long text and captions. [Keyboard, gesture and focus handling](../src/components/social/StoryViewer.tsx) · [Viewer styles](../src/components/social/StoryViewer.css)

PR #2386 suggests five seconds per photo. In nostr.buzz, photo and text slides use 65 milliseconds per UTF-16 code unit of slide text or caption, with a 7-second minimum and a 45-second maximum. Video starts muted and advances when actual playback ends. The progress meter follows media time. Hold, pause and a hidden tab suspend playback. Reduced-motion preference starts playback paused. A content warning requires **Show story** before loading media or marking a view. Loading and errors hold the slide. **Try again** is available after a failure or 30 seconds of loading. The live expiry still runs while paused. [Draft playback suggestion](https://github.com/anaskmh/nips/blob/79fbb15a0ee04637c4bdb6f4aeb8823512c08b05/79.md#story-sequence-multi-slide) · [Playback and timing](../src/components/social/StoryViewer.tsx)

**Choose what viewers share.** Use **View receipts off/on** in the Stories row or **Settings → Privacy & safety → Share story views**. Sharing is off by default. Authors can open **Viewers** on their own live slide to see volunteered receipts. To keep a slide, open your own public story and choose **Add to highlights**. It appears under **Highlights** on your profile. Open it there and choose **Remove from highlights** to unpin it, including after live expiry. [Preferences](../src/components/social/StoryRail.tsx) · [Profile highlights](../src/components/social/StoryHighlights.tsx)

## Protocol status

Research checked on **2026-12-06**. “Indexed” here means published in the upstream NIPs repository. Individual documents can still carry a `draft` label, and clients and relays vary in which optional NIPs they implement. Both the upstream index and its searchable mirror omit a Stories NIP. [Official index at the reviewed revision](https://github.com/nostr-protocol/nips/blob/7b2b4633a305db26e8356bb5454a6c190ad6083e/README.md#list) · [Current index](https://github.com/nostr-protocol/nips#list) · [NIP index mirror](https://nips.nostr.com/)

| Status | What an implementer can rely on |
| --- | --- |
| Indexed building blocks | NIP-01 defines event IDs, signatures, relay filters and addressable replacement. NIP-40 gives clients an absolute expiry time. NIP-09 defines an author's deletion request. Each addresses a different part of an event's lifetime. [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) · [NIP-40](https://github.com/nostr-protocol/nips/blob/master/40.md) · [NIP-09](https://github.com/nostr-protocol/nips/blob/master/09.md) |
| Indexed formats considered | NIP-38's `30315` replaces the current status for a given type. NIP-68's `20` puts pictures in picture feeds. NIP-71's `21`/`22` and `34235`/`34236` represent videos, including short portrait clips. None specifies an expiring mixed photo, video and text sequence. Stories reuse NIP-92's `imeta` field syntax. [NIP-38](https://github.com/nostr-protocol/nips/blob/master/38.md) · [NIP-68](https://github.com/nostr-protocol/nips/blob/master/68.md) · [NIP-71](https://github.com/nostr-protocol/nips/blob/master/71.md) · [NIP-92](https://github.com/nostr-protocol/nips/blob/master/92.md) |
| Indexed privacy and curation primitives | NIP-51 supports private items in follow sets. NIP-44 v2 encrypts event payloads. NIP-59 defines rumors, seals and gift wraps. NIP-17 applies these to private messages and file delivery. NIP-84's `9802` preserves a selected text excerpt and attribution, a different object from a pinned story slide. [NIP-51](https://github.com/nostr-protocol/nips/blob/master/51.md) · [NIP-44](https://github.com/nostr-protocol/nips/blob/master/44.md) · [NIP-59](https://github.com/nostr-protocol/nips/blob/master/59.md) · [NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md) · [NIP-84](https://github.com/nostr-protocol/nips/blob/master/84.md) |
| Open Stories proposal | **NIP-79: Stories**, PR #2386, proposes regular `19` slides, addressable `34237` sequences, a `15750` view receipt, `30079` highlight collections and a `10079` close-friends list. nostr.buzz uses its slide and sequence format. An unrelated open PR is titled **Add NIP-79: Digital Contracts, Covenants, and Agreements**. Identify the Stories draft by repository, PR and revision. [Stories PR](https://github.com/nostr-protocol/nips/pull/2386) · [Draft text at 79fbb15](https://github.com/anaskmh/nips/blob/79fbb15a0ee04637c4bdb6f4aeb8823512c08b05/79.md) · [Digital contracts PR #755](https://github.com/nostr-protocol/nips/pull/755) |
| Other open work | **Add kind 1418: short-lived story**, Registry of Kinds PR #20, records Mialuna's deployed one-photo-or-video format with the NIP-32 label namespace `mialuna.story`. It uses a different wire kind. **NIP-76: Reels Feed — Short-form Video Discovery and Interaction**, PR #2385, builds discovery and playback around NIP-71 videos. Neither format is emitted or consumed by this Stories implementation. [Registry PR #20](https://github.com/nostr-protocol/registry-of-kinds/pull/20) · [Mialuna v0.26.0 specification](https://github.com/Lwb89dev/mialuna/blob/v0.26.0/docs/stories.md) · [Reels PR #2385](https://github.com/nostr-protocol/nips/pull/2385) · [Open Stories title search](https://github.com/nostr-protocol/nips/pulls?q=is%3Apr+is%3Aopen+stories+in%3Atitle) |
| nostr.buzz conventions | Daily sequence identifiers, shorter composer lifetimes, two media filter hints, an encrypted follow set, dedicated story envelopes, private-only receipts and self-contained per-slide highlights. Other draft clients can read the public slide without supporting these additions. All numeric kinds used here already appear in the indexed NIPs or PR #2386. |

## Public slides

Sign a kind `19` event using NIP-01. Its immutable identity is the lowercase hex SHA-256 of the compact UTF-8 JSON array `[0,pubkey,created_at,kind,tags,content]`. Verify both the ID and its BIP-340 signature before using relay data. A fresh `d` on each new slide distinguishes otherwise identical drafts published in the same second. Kind `19` remains a regular event. A reader can accept a valid standalone slide that omits `d`. [NIP-01 event format](https://github.com/nostr-protocol/nips/blob/master/01.md#events-and-signatures) · [Slide builder and parser](../src/lib/social/stories.ts)

| Field | How to write and read it |
| --- | --- |
| `created_at`, `expiration` | Use Unix seconds. Include exactly one `["expiration","<decimal seconds>"]`. Require `created_at < expiration <= created_at + 86400`. A live viewer also requires `created_at <= now < expiration`. The writer defaults to 24 hours and offers 1, 6, 12 or 24 hours. Readers accept valid intermediate deadlines from other clients and reject missing or ambiguous deadlines. |
| Text | Put the body in `["text",body]`. nostr.buzz repeats the trimmed text in `content`. The draft supports a `bg` color and a `font` hint. This client accepts three- or six-digit hex colors for text backgrounds. |
| Photo or video | Put the optional caption in `content`. Supply an `imeta` with separate string fields such as `"url https://media.example/photo.png"`, `"m image/png"` and optionally `"x <sha256>"` or `"dim 1080x1920"`. This profile reads the first `imeta` directly. The caption can be empty. An invalid media descriptor invalidates that slide. [NIP-92 field syntax](https://github.com/nostr-protocol/nips/blob/master/92.md) |
| Accessibility and presentation | Use `alt` for an accessible description. The viewer prefers `imeta`'s `alt` field when present. A `content-warning` tag holds presentation until the viewer reveals the slide. The optional local `["filter","warm"]` selects a fixed sepia/saturation preset. `["filter","mono"]` selects grayscale. Original omits the tag. Look up these names in a fixed map and ignore unknown values. Each preset renders the same underlying file. |
| Bounds | The composer accepts up to 2,000 UTF-16 code units of text or caption and one nonempty file up to 24 MiB. Supported MIME subtypes are JPEG, PNG, GIF, WebP and AVIF for images, and MP4, WebM, Ogg, QuickTime and x-m4v for video. Playback also depends on browser codec support. Media URLs must be absolute HTTPS, at most 4,096 characters, without embedded credentials. The reader bounds displayed captions and text to 2,000 units and alt/warning text to 300. |

### Sequence and fallback order

A kind `34237` manifest references slides by immutable event ID. Write each reference as `["e",slideId,relayHintOrEmpty,"0"]`, then `"1"`, `"2"` and so on. The index is the string at array offset 3. Include the empty relay-hint slot when no hint is available. A manifest has its own required `d` and expiry. Its coordinate is `34237:<author pubkey>:<d>`. The nostr.buzz writer uses the UTC date `YYYY-MM-DD` and up to 256 live public slide IDs per manifest. Readers can also accept the draft's other sequence identifiers. [Draft sequence](https://github.com/anaskmh/nips/blob/79fbb15a0ee04637c4bdb6f4aeb8823512c08b05/79.md#story-sequence-multi-slide) · [Ordering implementation](../src/lib/social/stories.ts)

1. Keep one set of public subscriptions for the current account and follows. Independently batch additional authors from visible public avatars and the open public profile. Scrolling changes only the latter set. Both use `kinds:[19,34237]`, explicit hex `authors`, a lookback of 86,400 seconds, groups of up to 128 authors and a limit of 512 events per filter. An empty set produces no subscription. Merge and deduplicate the results, check authors on receipt and constrain any reference lookup to the manifest signer. Authenticated private inbox deliveries can supply a known peer's ring independently of public discovery. [Feed subscriptions](../src/hooks/useStories.ts)
2. Deduplicate slides by ID. For each manifest coordinate, select the newest `created_at`. Break timestamp ties with the lexicographically lowest event ID. Then discard future or expired manifests. In a valid manifest inspect at most its first 256 `e` tags. If all indices are one to four decimal digits, order them numerically, keeping tag order for ties. If any index is missing or malformed, retain wire order.
3. Use only available, live public slides from the manifest signer. Ignore missing IDs, repeated IDs, other authors' slides and private rumors. Across overlapping manifests, the newest winning manifest claims a given ID first. For each author walk the slides in ascending `created_at`, then ascending ID. Emit a manifest group when its first member is reached. Unreferenced slides keep chronological fallback order. Even a single validated public slide with **no manifest** is playable.

**Publishing order matters.** Upload the media, if any. Sign and publish the slide first. After acknowledgement, read this author's public slides for that UTC day and latest manifest for that exact author and `d`. Order the still-live slides, keep up to 255 predecessors and append the new slide. Sign and publish the replacement manifest with expiry equal to the latest expiry among its members. A retry of the same pending draft can reuse the prepared slide. If only the manifest write fails, the slide has already been published. Relays can return different subsets or disagree about the winning manifest after concurrent posts. These cases are why fallback ordering includes older and omitted live slides. [Publishing and partial-success handling](../src/hooks/useStories.ts)

**Expiry is enforced by the reader.** Recheck deadlines on a clock tick and after returning to a suspended tab, including during pause, media loading and warnings. A relay may ignore NIP-40, store expired events indefinitely or reject an unfamiliar kind. Even an implementing relay can retain a copy. NIP-11's `supported_nips` and `limitation.max_limit` can help explain a relay's response. The composer deadline controls the live viewer. It cannot revoke downloads, screenshots or media-server copies. [NIP-40 relay and client behavior](https://github.com/nostr-protocol/nips/blob/master/40.md) · [NIP-11 relay information](https://github.com/nostr-protocol/nips/blob/master/11.md)

## Close friends and private view receipts

### Save the audience

The draft's public `friends-only` marker and `p` tags expose the membership and plaintext to anyone who obtains the event. nostr.buzz hides such events on public read paths, including highlights, even if the viewer appears in a tag. Its confidential audience uses a NIP-51 follow set instead. Look up `{"kinds":[30000],"authors":[ownerHex],"#d":["nostr.buzz-close-friends"]}` and take the winning signed event for that coordinate. The only tag the writer emits is `["d","nostr.buzz-close-friends"]`. Put the selected members in a JSON array of `["p",pubkeyHex]` tags, serialize it, NIP-44 v2 encrypt it to the owner and store the ciphertext in `content`. The set's existence, owner and update time remain visible. A failed read or decryption must never silently replace a saved set with an empty one. [NIP-51 private items](https://github.com/nostr-protocol/nips/blob/master/51.md) · [Private list implementation](../src/lib/social/storyPrivacy.ts)

### Deliver one slide

1. Build one unsigned kind `19` rumor, with a computed NIP-01 ID, valid expiry and exactly one `["friends-only",""]`. Keep the audience list outside the rumor. For media, encrypt the original bytes locally with a fresh 256-bit AES-GCM key, 96-bit nonce and 128-bit authentication tag. Upload the ciphertext to Blossom. Inside the rumor put the ciphertext URL and original MIME type in `imeta`, and include `["encryption-algorithm","aes-gcm"]`, `["decryption-key",keyHex]` and `["decryption-nonce",nonceHex]`. Any uploaded-file `x` describes the ciphertext. A public URL pointing to plaintext would expose those bytes regardless of how the event is delivered. [File encryption](../src/lib/dm/fileCrypto.ts) · [NIP-17 file-message precedent](https://github.com/nostr-protocol/nips/blob/master/17.md#file-message)
2. For each distinct recipient **and the story author**, NIP-44 encrypt the serialized rumor to the recipient. Put it in a signed kind `13` seal from the author, with empty tags. Encrypt that seal for the same recipient under a fresh, one-use wrapping key and sign a stored kind `1059` gift wrap with it. Send only the outer event to that recipient's relays. The signed outer tags are `["p",recipientHex]`, `["k","19"]` and `["expiration",deadline]`. The inner story ID stays the same across copies. Randomize the seal and wrap times within the preceding two days. Use the inner time to validate story lifetime. [NIP-44 v2](https://github.com/nostr-protocol/nips/blob/master/44.md) · [NIP-59](https://github.com/nostr-protocol/nips/blob/master/59.md) · [Story envelopes](../src/lib/dm/nip17.ts)
3. Subscribe by outer kind, `#p` for the signed-in account and `#k` for `"19"` or `"15750"`. The outer signer varies per envelope. Authenticate the sender by decrypting and verifying kind `13`, then matching the inner author to the seal signer and recomputing the rumor ID. Verify the outer signature, unique recipient, kind hint and expiry, require agreement with the inner kind and expiry, and apply the live slide validator. Deduplicate by inner ID. An unreadable, unmarked or expired delivery cannot enter the public feed, chat history or highlights. Local media playback fetches ciphertext directly and decrypts on the recipient's device. [Inbox and bounded media reader](../src/lib/social/storyPrivacy.ts)

The outer `p`, `k` and deadline deliberately support a dedicated Stories subscription. A relay receiving the envelope knows its recipient, the class of delivery and the deadline. The media host can observe requests. Recipients can keep or share decrypted content. Removing a person from the follow set changes future sends. Each earlier delivery already went to that person's key. [NIP-59 relay considerations](https://github.com/nostr-protocol/nips/blob/master/59.md#other-considerations)

**Private media transport.** Use a fresh ephemeral Blossom signing identity for each private upload. Authorize only the target server. Send an `application/octet-stream` file named for its ciphertext hash. The 24 MiB plaintext limit allows up to 16 additional ciphertext bytes for the AES-GCM tag. Uploads and direct downloads omit cookies and referrers. Private downloads bypass the public preview proxy and revoke the local object URL when its scope ends. The encrypted slide carries the material needed to view the file, including its original MIME. [Upload and download implementation](../src/lib/social/storyPrivacy.ts) · [Private attachment lifecycle](../src/hooks/useStoryPrivacy.ts)

**Relay routing.** The sender prefers the recipient's kind `10050` inbox relays. If that list is unavailable, nostr.buzz tries the recipient's NIP-65 read relays plus default inbox relays, or defaults plus configured write relays when neither list is available. This fallback is a local delivery choice. NIP-17 itself directs DM senders to use the advertised inbox. The Stories inbox requests up to 1,000 wraps per inner kind, starting three days before the current UTC day to cover backdated envelopes. Separate filters keep receipt volume from consuming the slide request's entire history limit. Ordinary chats and the push server skip these tagged story envelopes. A delivery retry can reuse an unacknowledged envelope and skip already acknowledged recipients. [Relay routing and limits](../src/hooks/useStoryPrivacy.ts) · [NIP-17 inbox rules](https://github.com/nostr-protocol/nips/blob/master/17.md#relays) · [Outbox](../src/lib/social/storyPrivacy.ts)

### Count voluntary views

The draft describes public receipts and an optional gift-wrapped form. nostr.buzz uses only the wrapped form. Viewing first marks a live slide seen locally for the current account or guest on this browser. The viewer can opt in to private receipts with a NIP-44-capable signer. A first eligible view of another author's live slide then creates a kind `15750` **unsigned rumor** with empty content, one `["e",slideId]`, one `["p",slideAuthor]` and the slide's `expiration`. Seal and wrap it to **the author alone**, using `["k","15750"]` on the outer `1059`. A private slide is referenced by its inner rumor ID. The author counts distinct authenticated viewer pubkeys for that slide. Replays count once. Their own views, guest views, opted-out views and profile highlight playback send no receipt. An empty count only means no qualifying receipt arrived. [Draft receipt alternatives](https://github.com/anaskmh/nips/blob/79fbb15a0ee04637c4bdb6f4aeb8823512c08b05/79.md#seen-by--view-receipt) · [Seen state and opt-in](../src/lib/social/storyPreferences.ts) · [Receipt sender](../src/hooks/useStories.ts)

## Persistent profile highlights

The draft uses kind `30079` as a named collection of pointers. A pointer can stop resolving after a relay expires the original. The nostr.buzz writer uses one addressable event per public slide. Its `content` is empty. On pin, write `["d","story-"+slide.id]`, `["e",slide.id]`, and `["story",JSON.stringify(originalSignedPublicSlide)]`, plus a human-readable `alt`. The value of `story` is a JSON **string** containing the complete original event, including `id` and `sig`. Keep its original expiry and signature intact. [Draft highlights](https://github.com/anaskmh/nips/blob/79fbb15a0ee04637c4bdb6f4aeb8823512c08b05/79.md#story-highlights-pinned-stories) · [Highlight writer and reader](../src/lib/social/stories.ts)

Query `30079` by **profile owner**. Select the winning replacement per coordinate before reading its references. For an embedded slide, require kind `19`, the same author as the highlight, a matching referenced ID, a valid original ID/signature and a valid public slide schema. Only the highlight view can display it beyond its original expiry. A pointer-only highlight can render while a same-author original is retrievable. The reader bounds references to 256 per event and embedded JSON to 32,768 code units per snapshot. Text travels with the snapshot. Photo and video playback still require the media bytes at the referenced host.

**Remove a highlight** by publishing a newer `30079` to the same `d`, with `alt`, empty content and **no `e` or `story` tags**. Readers that see both versions select the newer empty one. An active slide keeps its original deadline, and someone with a saved snapshot can still read it. NIP-09 separately defines signed kind `5` deletion requests by event ID or address. NIP-40 expiry, replacements and deletion requests cannot guarantee permanent erasure from relays, media servers, recipient devices or backups. [NIP-09 deletion semantics](https://github.com/nostr-protocol/nips/blob/master/09.md) · [NIP-40 relay behavior](https://nips.nostr.com/40#relay-behavior)

When removing a slide from another client's multi-slide collection, the writer preserves the collection's content, other references, snapshots and tags. It updates each known collection that actually referenced the slide. The reader also honors a signed kind `5` that names the highlight or original with an `e` tag and has the same author. A deletion by collection address carries `["a","30079:<owner>:<d>"]` and should include `["k","30079"]`. Query `#a` **and** `authors:[owner]`. Match the exact address and its signer, and hide revisions with `collection.created_at <= deletion.created_at`. A later revision can appear again. This is separate from the ordinary unpin action. [Profile highlight mutations](../src/hooks/useStories.ts) · [Coordinate and time check](../src/lib/social/stories.ts) · [ID-based deletion](../src/hooks/useLiveSocialEvents.ts)

## Developer checks

From the repository root, run the Stories suites with installed dependencies. The full project command also type-checks, lints, runs push-server tests and Vitest, and builds the application. [Project scripts](../package.json)

```sh
./node_modules/.bin/vitest run src/lib/social/stor src/hooks/useStor src/components/social/Stor
npm test
```

For an offline interoperability check, load the [fixture](stories-examples.json) into a test pool and set the clock to `viewAt`. Supply only events available at the chosen time. Keep the signed seals as expected intermediate values. Only the `1059` wraps travel to inbox relays.

| Exercise | What to check |
| --- | --- |
| Public discovery and ordering | Deliver duplicate slides, return a stale manifest, omit a reference, or fail the manifest publish after accepting the slide. Compare the two manifest orders below. A foreign-author reference cannot claim another author's slide. Cross UTC midnight with a still-live previous-day slide. [Codec and ordering tests](../src/lib/social/stories.test.ts) |
| Expiry and retention | Read each slide one second before and exactly at its deadline. Try a future-dated slide, a duplicated expiry and a lifetime over 86,400 seconds. Return an expired slide from a retaining relay. Check the live ring, an open paused viewer and the separate highlight view after the original disappears. [Slide and highlight tests](../src/lib/social/stories.test.ts) |
| Private delivery | Use the author, friend and an unrelated synthetic recipient. Verify the follow set and both gift-wrap layers, compare inner IDs, and decrypt the PNG. Change recipient, kind hint or deadline. Replay a receipt and deliver a marked public slide. Check that only the intended Stories inbox opens a valid copy. Simulate a partial acknowledgement and retry. [Privacy and delivery tests](../src/lib/social/storyPrivacy.test.ts) |
| Composer | Try an empty file, unsupported MIME, 24 MiB and one byte over, and a 2,000-unit caption. Change audience or filter and retry after a failed save. Switch accounts during approval. Verify the uploaded private bytes differ from the original. [Composer tests](../src/components/social/StoryComposer.test.tsx) |
| Discovery and navigation | Record Stories subscription filters while scrolling Social and opening a one-to-one chat with an unfollowed synthetic account. The home batch stays stable and the DM peer is never added to a public Stories filter by that chat. Advance from the last of one author's three slides to the first of another author's two. Expect “Story 1 of 2”, a fresh progress bar and a working Previous control. Repeat from a profile ring to check single-author playback. [Feed subscriptions](../src/hooks/useStories.ts) · [Viewer queue](../src/components/social/StoriesProvider.tsx) |
| Accessible playback | At phone and desktop widths, use keyboard alone, tap, swipe and hold. Test RTL, reduced motion, a hidden tab, loading/error/retry, an unrevealed warning and a video with delayed playback. Toggle receipts, replay a slide, open an expired highlight and check which views reach the author's viewer list. [Expiry, warning and highlight playback tests](../src/components/social/StoryViewer.test.tsx) · [Viewer](../src/components/social/StoryViewer.tsx) |

## Signed examples and offline replay

Use [stories-examples.json](stories-examples.json) as a local relay transcript. Every signed object has all seven NIP-01 fields. Each private delivery contains the signed outer `wrap` exactly as a relay would receive it, plus the decrypted signed `seal` for inspection. Inner rumors are unsigned by design. The identity keys are synthetic. The fixture contains only public Nostr keys, and verification requires no login, private key, upload or relay connection.

| Fixture | Expected result |
| --- | --- |
| `publicSlides`, `sequence` | At `viewAt` (2025-01-01 00:03:20 UTC) show text, photo, then video. The daily manifest lists only the first two. The video arrived after that manifest. With the manifest absent, all three still play chronologically. Lifetimes are 1, 24 and 6 hours respectively. |
| `positionedSequence` | At 00:03:31 UTC a newer manifest written in another client wins at the same address. Its first wire reference has index 1. Show photo (index 0), text (index 1), then the unlisted video. The original slide signatures still verify. |
| `friendSet`, `privateStory`, `mediaCiphertextBase64` | The author's follow set decrypts to one friend. The friend and author unwrap different deliveries of the same 12-hour photo rumor. Its locally decrypted file is the same one-pixel amber PNG as the public photo. The example media URLs use a reserved domain. The WebM descriptor illustrates signing and validation only. |
| `viewReceipt` | The friend's opted-in receipt targets the **private slide ID**. Only the story author receives the envelope. |
| `pin`, `unpin` | The embedded public photo equals the complete signed source. At `1735776061`, with the original absent from the relay and only the pin returned, the photo descriptor survives. Once the later replacement arrives, the pin is gone. |
| `deleteVideo`, `deletePinAddress` | Two NIP-09 requests. One names the video by ID. The other names the highlight coordinate and covers revisions up to and including the unpin timestamp. Neither request is necessary to unpin. |

Verify the signatures with public data alone by running this from the repository root with its dependencies installed.

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getEventHash, verifyEvent } from 'nostr-tools';
const f = JSON.parse(readFileSync('docs/stories-examples.json', 'utf8'));
const copies = [f.privateStory.toFriend, f.privateStory.toAuthor, f.viewReceipt.toAuthor];
const snapshot = JSON.parse(f.pin.tags.find(t => t[0] === 'story')[1]);
const events = [...Object.values(f.publicSlides), f.sequence, f.positionedSequence, f.pin, f.unpin,
  f.deleteVideo, f.deletePinAddress, f.friendSet, ...copies.flatMap(c => [c.seal, c.wrap]), snapshot];
for (const e of events) {
  assert.equal(e.id, getEventHash(e));
  assert.ok(verifyEvent({ ...e }), e.id);
}
assert.deepEqual(snapshot, f.publicSlides.photo);
console.log(events.length + ' signatures checked, including the embedded slide.');
JS
```

<details>
<summary>Reproduce every byte, decrypt the three deliveries and verify the relationships</summary>

The program below uses the repository's locked `nostr-tools` and `@noble/curves` packages and Node.js Web Crypto. All fixture identity scalars, wrapping keys, nonces and signature randomness derive from public test labels. Production clients use fresh cryptographic randomness. Running the command compares the regenerated JSON byte for byte with the supplied fixture. Adding `- --emit` to the Node command prints the regenerated JSON to standard output.

```sh
sed -n '/^```js$/,/^```$/p' docs/stories-nip.md | sed '1d;$d' | node --input-type=module
```

```js
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { schnorr } from '@noble/curves/secp256k1.js';
import { getEventHash, getPublicKey, nip44, verifyEvent } from 'nostr-tools';

const hash = data => createHash('sha256').update(data).digest();
const bytes = label => hash('nostr.buzz/offline-stories/v1/' + label);
const secret = role => bytes('identity/' + role);
const pub = role => getPublicKey(secret(role));
const tag = (event, name) => event.tags.find(t => t[0] === name)?.[1];
const { subtle } = webcrypto;
const { getConversationKey } = nip44.v2.utils;

function rumor(role, kind, created_at, tags, content = '') {
  const event = { pubkey: pub(role), created_at, kind, tags, content };
  return { ...event, id: getEventHash(event) };
}
function signed(role, ...fields) {
  const event = rumor(role, ...fields);
  const sig = schnorr.sign(Buffer.from(event.id, 'hex'), secret(role), bytes('aux/' + event.id));
  return { ...event, sig: Buffer.from(sig).toString('hex') };
}
function encrypt(object, from, to, label) {
  return nip44.v2.encrypt(JSON.stringify(object), getConversationKey(secret(from), pub(to)), bytes('nonce/' + label));
}
function decrypt(event, recipient) {
  return JSON.parse(nip44.v2.decrypt(event.content, getConversationKey(secret(recipient), event.pubkey)));
}
function delivery(inner, from, to, label) {
  const wrapper = 'wrapper/' + label;
  const time = layer => inner.created_at - bytes('time/' + label + '/' + layer).readUInt32BE() % 172800;
  const seal = signed(from, 13, time('seal'), [], encrypt(inner, from, to, label + '/seal'));
  const tags = [['p', pub(to)], ['k', String(inner.kind)], ['expiration', tag(inner, 'expiration')]];
  const wrap = signed(wrapper, 1059, time('wrap'), tags, encrypt(seal, wrapper, to, label + '/wrap'));
  return { seal, wrap };
}

const start = 1735689600; // 2025-01-01 00:00:00 UTC
const slideTags = (n, until) => [
  ['d', '00000000-0000-4000-8000-' + String(n).padStart(12, '0')], ['expiration', String(until)],
];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4v0sCAASNAdK/UnXZAAAAAElFTkSuQmCC', 'base64');
const imageHash = hash(png).toString('hex');
const text = signed('author', 19, start, [
  ...slideTags(1, start + 3600), ['text', 'The studio opens at nine.'], ['bg', '#164e63'], ['alt', 'Text story'],
], 'The studio opens at nine.');
const photo = signed('author', 19, start + 60, [
  ...slideTags(2, start + 60 + 86400),
  ['imeta', 'url https://media.example/' + imageHash + '.png', 'm image/png', 'x ' + imageHash, 'dim 1x1'],
  ['filter', 'warm'], ['alt', 'An amber pixel'],
], 'Mixing amber.');
const sequence = signed('author', 34237, start + 62, [
  ['d', '2025-01-01'], ['expiration', tag(photo, 'expiration')], ['alt', 'Daily story sequence'],
  ['e', text.id, '', '0'], ['e', photo.id, '', '1'],
]);
const positionedSequence = signed('author', 34237, start + 210, [
  ['d', '2025-01-01'], ['expiration', tag(photo, 'expiration')], ['alt', 'Story sequence'],
  ['e', text.id, '', '1'], ['e', photo.id, '', '0'],
]);
const video = signed('author', 19, start + 120, [
  ...slideTags(3, start + 120 + 21600), ['imeta', 'url https://media.example/studio.webm', 'm video/webm'],
  ['filter', 'mono'], ['alt', 'Studio doors opening'],
]);
const highlightTags = [['d', 'story-' + photo.id], ['alt', 'Story highlight']];
const pin = signed('author', 30079, start + 160, [...highlightTags, ['e', photo.id], ['story', JSON.stringify(photo)]]);
const unpin = signed('author', 30079, start + 86600, highlightTags);
const deleteVideo = signed('author', 5, start + 300, [['e', video.id], ['k', '19']]);
const coordinate = '30079:' + pin.pubkey + ':' + tag(pin, 'd');
const deletePinAddress = signed('author', 5, unpin.created_at, [['a', coordinate], ['k', '30079']]);
const members = [['p', pub('friend')]];
const friendSet = signed('author', 30000, start - 60, [['d', 'nostr.buzz-close-friends']],
  encrypt(members, 'author', 'author', 'follow-set'));

const key = bytes('media/key');
const iv = bytes('media/iv').subarray(0, 12);
const aes = await subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);
const cipher = Buffer.from(await subtle.encrypt({ name: 'AES-GCM', iv }, aes, png));
const cipherHash = hash(cipher).toString('hex');
const privateExpiry = start + 135 + 43200;
const privateSlide = rumor('author', 19, start + 135, [
  ...slideTags(4, privateExpiry), ['friends-only', ''],
  ['imeta', 'url https://media.example/' + cipherHash + '.bin', 'm image/png', 'x ' + cipherHash],
  ['encryption-algorithm', 'aes-gcm'], ['decryption-key', key.toString('hex')],
  ['decryption-nonce', iv.toString('hex')], ['alt', 'Photo story'],
], 'First proof, for the studio team.');
const seen = rumor('friend', 15750, start + 180, [
  ['e', privateSlide.id], ['p', pub('author')], ['expiration', String(privateExpiry)],
]);
const example = {
  viewAt: start + 200,
  publicSlides: { text, photo, video }, sequence, positionedSequence, pin, unpin, deleteVideo, deletePinAddress, friendSet,
  mediaCiphertextBase64: cipher.toString('base64'),
  privateStory: { rumorId: privateSlide.id, toFriend: delivery(privateSlide, 'author', 'friend', 'slide/friend'),
    toAuthor: delivery(privateSlide, 'author', 'author', 'slide/author') },
  viewReceipt: { rumorId: seen.id, toAuthor: delivery(seen, 'friend', 'author', 'receipt/author') },
};

function checkSigned(event) {
  assert.equal(getEventHash(event), event.id);
  assert.ok(verifyEvent({ ...event }));
}
function open(copy, recipient, expected) {
  checkSigned(copy.wrap);
  assert.equal(tag(copy.wrap, 'p'), pub(recipient));
  const seal = decrypt(copy.wrap, recipient);
  assert.deepEqual(seal, copy.seal);
  checkSigned(seal);
  const inner = decrypt(seal, recipient);
  assert.deepEqual(inner, expected);
  assert.equal(inner.pubkey, seal.pubkey);
  assert.equal(inner.id, getEventHash(inner));
  assert.ok(!('sig' in inner));
  assert.equal(tag(copy.wrap, 'k'), String(inner.kind));
  assert.equal(tag(copy.wrap, 'expiration'), tag(inner, 'expiration'));
  return inner;
}
for (const event of [text, photo, video, sequence, positionedSequence, pin, unpin, deleteVideo, deletePinAddress, friendSet]) checkSigned(event);
assert.deepEqual(sequence.tags.filter(t => t[0] === 'e'), [['e', text.id, '', '0'], ['e', photo.id, '', '1']]);
assert.deepEqual(positionedSequence.tags.filter(t => t[0] === 'e').sort((a, b) => Number(a[3]) - Number(b[3])).map(t => t[1]),
  [photo.id, text.id]);
assert.deepEqual(JSON.parse(tag(pin, 'story')), photo);
assert.equal(tag(pin, 'e'), photo.id);
assert.equal(tag(unpin, 'd'), tag(pin, 'd'));
assert.ok(unpin.created_at > Number(tag(photo, 'expiration')) && !tag(unpin, 'e') && !tag(unpin, 'story'));
assert.equal(tag(deleteVideo, 'e'), video.id);
assert.equal(tag(deletePinAddress, 'a'), '30079:' + unpin.pubkey + ':' + tag(unpin, 'd'));
assert.deepEqual(decrypt(friendSet, 'author'), members);
const opened = open(example.privateStory.toFriend, 'friend', privateSlide);
open(example.privateStory.toAuthor, 'author', privateSlide);
const receipt = open(example.viewReceipt.toAuthor, 'author', seen);
assert.equal(tag(receipt, 'e'), opened.id);
assert.equal(tag(receipt, 'p'), opened.pubkey);
assert.throws(() => decrypt(example.privateStory.toFriend.wrap, 'outsider'));
const mediaKey = await subtle.importKey('raw', Buffer.from(tag(opened, 'decryption-key'), 'hex'), 'AES-GCM', false, ['decrypt']);
const restored = await subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(tag(opened, 'decryption-nonce'), 'hex') },
  mediaKey, Buffer.from(example.mediaCiphertextBase64, 'base64'));
assert.deepEqual(Buffer.from(restored), png);

const output = JSON.stringify(example, null, 2) + '\n';
if (process.argv.includes('--emit')) process.stdout.write(output);
else {
  assert.equal(readFileSync('docs/stories-examples.json', 'utf8'), output);
  console.log('Reproduced all event IDs, signatures, encrypted deliveries and media bytes.');
}
```

</details>
