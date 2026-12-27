import SwiftUI

@main
struct NostrBuzzApp: App {
    @UIApplicationDelegateAdaptor(Push.self) private var push
    @State private var opened: URL?

    var body: some Scene {
        WindowGroup {
            WebApp(opened: opened)
                .ignoresSafeArea()
                // nostr: links from other apps go to the page that opens them on the web.
                .onOpenURL { url in opened = WebApp.page(for: url) }
        }
    }
}
