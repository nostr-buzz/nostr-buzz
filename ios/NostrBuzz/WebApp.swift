import SwiftUI
import UIKit
import WebKit

/// nostr.buzz in a web view that belongs to the app: its data stays, calls play inline, the
/// camera and microphone work, and other sites open in the browser.
struct WebApp: UIViewRepresentable {
    static let home = URL(string: "https://nostr.buzz/")!
    var opened: URL?

    /// The web app's own page for a `nostr:` link, or nil for anything else.
    static func page(for url: URL) -> URL? {
        guard url.scheme?.lowercased() == "nostr" else { return nil }
        var parts = URLComponents(url: home.appendingPathComponent("open"), resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "uri", value: url.absoluteString)]
        return parts.url
    }

    /// Only our own pages run inside the app. Host names are compared whole.
    static func isOurs(_ url: URL?) -> Bool {
        url?.scheme == "https" && url?.host() == home.host()
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        // Tells the site it is already installed (isStandalone in src/lib/push/client.ts).
        configuration.applicationNameForUserAgent = "NostrBuzzApp/1"
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        // With WKAppBoundDomains in Info.plist: the service worker runs, and only on our site.
        configuration.limitsNavigationsToAppBoundDomains = true

        if let push = Push.shared { configuration.userContentController.addScriptMessageHandler(push, contentWorld: .page, name: Push.name) }

        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.allowsBackForwardNavigationGestures = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.isOpaque = false
        view.backgroundColor = .systemBackground
        Push.shared?.view = view
        view.load(URLRequest(url: Push.shared?.start ?? Self.home))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        guard let opened, opened != context.coordinator.opened else { return }
        context.coordinator.opened = opened
        view.load(URLRequest(url: opened))
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        var opened: URL?
        private var retry: Task<Void, Never>?

        // MARK: Pages

        func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard action.targetFrame?.isMainFrame ?? true, let url = action.request.url else { return .allow }
            if WebApp.isOurs(url) || ["blob", "about"].contains(url.scheme) { return .allow }
            openOutside(url)
            return .cancel
        }

        /// `window.open` and `target="_blank"`.
        func webView(_ view: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url {
                if WebApp.isOurs(url) { view.load(action.request) } else { openOutside(url) }
            }
            return nil
        }

        private func openOutside(_ url: URL) {
            guard ["https", "http", "mailto", "tel", "lightning", "bitcoin"].contains(url.scheme?.lowercased()) else { return }
            UIApplication.shared.open(url)
        }

        /// Opened with no connection: tried again until it is back.
        func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            guard (error as NSError).domain == NSURLErrorDomain, (error as NSError).code != NSURLErrorCancelled else { return }
            retry?.cancel()
            retry = Task { @MainActor [weak view] in
                try? await Task.sleep(for: .seconds(3))
                guard !Task.isCancelled, let view, view.url == nil else { return }
                view.load(URLRequest(url: WebApp.home))
            }
        }

        /// iOS ends the page's process when memory runs out, which leaves a white screen.
        func webViewWebContentProcessDidTerminate(_ view: WKWebView) { view.reload() }

        // MARK: Camera, microphone and the page's own questions

        func webView(_ view: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
            // iOS itself still asks the person once.
            origin.protocol == "https" && origin.host == WebApp.home.host() && frame.isMainFrame ? .grant : .deny
        }

        func webView(_ view: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
            _ = await ask(view, message, cancel: false)
        }

        func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
            await ask(view, message, cancel: true)
        }

        private func ask(_ view: WKWebView, _ message: String, cancel: Bool) async -> Bool {
            guard var top = view.window?.rootViewController else { return false }
            while let next = top.presentedViewController { top = next }
            return await withCheckedContinuation { answer in
                let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
                if cancel { alert.addAction(UIAlertAction(title: String(localized: "Cancel"), style: .cancel) { _ in answer.resume(returning: false) }) }
                alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { _ in answer.resume(returning: true) })
                top.present(alert, animated: true)
            }
        }
    }
}
