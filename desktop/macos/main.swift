// nostr.buzz Links: opens nostr: links from any app on the Mac in nostr.buzz.
//
// Websites can't take plain nostr: links (browsers only let them have web+nostr:), so this
// small app does it for the whole system: macOS hands it every nostr: link, and it opens the
// profile, post or article in the installed nostr.buzz app, or on the website when the app
// isn't installed. It has no window and quits right away.
//
// Only public ids (npub, nprofile, note, nevent, naddr) are passed on. A private key (nsec)
// never leaves the Mac this way.

import AppKit

let site = "https://nostr.buzz"

/// The public NIP-19 id a Nostr link names, or nil for anything else.
func nostrID(in link: String) -> String? {
    let text = link.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard text.count <= 4096 else { return nil }
    let pattern = #"^(?:web\+)?nostr:(?://)?((?:npub|nprofile|note|nevent|naddr)1[02-9ac-hj-np-z]{6,})(?:[/?#].*)?$"#
    guard let match = try? NSRegularExpression(pattern: pattern).firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
          let id = Range(match.range(at: 1), in: text) else { return nil }
    return String(text[id])
}

/// The installed nostr.buzz app (a Chrome or Edge web app) when there is one: it opens
/// web+nostr: links in its own window.
func installedApp(for link: URL) -> URL? {
    guard let app = NSWorkspace.shared.urlForApplication(toOpen: link),
          let bundle = Bundle(url: app),
          bundle.bundleIdentifier != Bundle.main.bundleIdentifier,
          let start = bundle.object(forInfoDictionaryKey: "CrAppModeShortcutURL") as? String,
          start.hasPrefix(site + "/") else { return nil }
    return app
}

func say(_ title: String, _ detail: String) {
    if #available(macOS 14, *) { NSApp.activate() } else { NSApp.activate(ignoringOtherApps: true) }
    let alert = NSAlert()
    alert.messageText = NSLocalizedString(title, comment: "")
    alert.informativeText = NSLocalizedString(detail, comment: "")
    alert.addButton(withTitle: NSLocalizedString("OK", comment: ""))
    alert.runModal()
}

func open(_ link: String) {
    if link.lowercased().contains("nsec1") {
        return say("Can't open this link", "This is a private key (nsec). Never share it.")
    }
    guard let id = nostrID(in: link) else {
        return say("Can't open this link", "No Nostr link found.")
    }
    if let appLink = URL(string: "web+nostr:\(id)"), installedApp(for: appLink) != nil {
        NSWorkspace.shared.open(appLink)
    } else if let page = URL(string: "\(site)/\(id)") {
        NSWorkspace.shared.open(page)
    }
}

final class Helper: NSObject, NSApplicationDelegate {
    private var handled = false

    func application(_ application: NSApplication, open urls: [URL]) {
        handled = true
        for url in urls { open(url.absoluteString) }
        NSApp.terminate(nil)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let byHand = notification.userInfo?[NSApplication.launchIsDefaultUserInfoKey] as? Bool ?? true
        if byHand { return setUp() }
        // Started for a link, which arrives next. Never stay running without one.
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [self] in
            if !handled { NSApp.terminate(nil) }
        }
    }

    /// Opened from Finder: makes this the Mac's app for nostr: links (macOS asks first when
    /// another app has them) and says so.
    private func setUp() {
        NSWorkspace.shared.setDefaultApplication(at: Bundle.main.bundleURL, toOpenURLsWithScheme: "nostr") { error in
            DispatchQueue.main.async {
                if error == nil {
                    say("Nostr links open in nostr.buzz", "Click any nostr: link to try it.")
                } else {
                    say("Nostr links not set up", "Open this app again to try again.")
                }
                NSApp.terminate(nil)
            }
        }
    }
}

let helper = Helper()
NSApplication.shared.delegate = helper
NSApplication.shared.run()
