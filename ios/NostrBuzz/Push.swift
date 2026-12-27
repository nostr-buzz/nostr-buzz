import UIKit
import UserNotifications
import WebKit

/// Notifications for the page, which has none of its own in a web view: asks iOS, hands the page this
/// phone's address at Apple, and passes taps back. The page's side is src/lib/push/native.ts.
@MainActor
final class Push: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate, WKScriptMessageHandlerWithReply {
    static let name = "buzzPush"
    static private(set) weak var shared: Push?

    /// The page news go to.
    weak var view: WKWebView?
    /// Tapped before there was a page: where to start.
    private(set) var start: URL?
    private var token: String?
    private var waiting: [CheckedContinuation<Void, Never>] = []

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        Push.shared = self
        UNUserNotificationCenter.current().delegate = self
        NotificationCenter.default.addObserver(self, selector: #selector(opened), name: UIApplication.didBecomeActiveNotification, object: nil)
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken data: Data) {
        token = data.map { String(format: "%02x", $0) }.joined()
        answerWaiting()
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) { answerWaiting() }

    private func answerWaiting() {
        waiting.forEach { $0.resume() }
        waiting = []
    }

    // MARK: Asked by the page

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == "https",
              message.frameInfo.securityOrigin.host == WebApp.home.host(),
              let body = message.body as? [String: Any] else { return (nil, "Not allowed") }
        switch body["do"] as? String {
        case "ask":
            _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
            return (await state(), nil)
        case "state":
            return (await state(), nil)
        case "badge":
            try? await UNUserNotificationCenter.current().setBadgeCount(max(0, body["count"] as? Int ?? 0))
            return (nil, nil)
        default:
            return (nil, "Unknown")
        }
    }

    private func state() async -> [String: String] {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .notDetermined: return ["permission": "default"]
        case .denied: return ["permission": "denied"]
        default: break
        }
        if token == nil {
            // iOS doesn't always answer without a connection. The page tries again by itself.
            let limit = Task { try? await Task.sleep(for: .seconds(8)); answerWaiting() }
            await withCheckedContinuation { waiting.append($0); UIApplication.shared.registerForRemoteNotifications() }
            limit.cancel()
        }
        guard let token else { return ["permission": "granted"] }
        #if DEBUG
        let host = "api.sandbox.push.apple.com"
        #else
        let host = "api.push.apple.com"
        #endif
        return ["permission": "granted", "endpoint": "https://\(host)/3/device/\(token)"]
    }

    // MARK: Told to the page

    private func tell(_ news: [String: String]) {
        view?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('nostr-buzz:native', { detail: news }))",
                                  arguments: ["news": news], in: nil, in: .page)
    }

    /// The open app shows its own alerts. Only a test is shown over it.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        guard let test = notification.request.content.userInfo["test"] as? String else { return [] }
        tell(["type": "test", "id": test])
        return [.banner, .sound]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let content = response.notification.request.content.userInfo
        guard let path = content["path"] as? String else { return }
        if let test = content["test"] as? String { tell(["type": "test", "id": test]) }
        if let view, view.url != nil, !view.isLoading {
            tell(["type": "open", "path": path])
        } else if let url = URL(string: path, relativeTo: WebApp.home)?.absoluteURL, WebApp.isOurs(url) {
            // The tap started the app: its first page is this one.
            start = url
            view?.load(URLRequest(url: url))
        }
    }

    /// Everything waiting is in the app now, so the lock screen is cleared.
    @objc private func opened() {
        Task {
            let center = UNUserNotificationCenter.current()
            for notification in await center.deliveredNotifications() {
                if let test = notification.request.content.userInfo["test"] as? String { tell(["type": "test", "id": test]) }
            }
            center.removeAllDeliveredNotifications()
        }
    }
}
