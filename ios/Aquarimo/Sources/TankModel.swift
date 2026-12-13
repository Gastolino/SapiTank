import AVFoundation
import SwiftUI
import WebKit

/// The web view that holds the site, and the bridge by which its pages ask the phone for what they cannot do.
///
/// A page posts `{id, method, params}` to `window.webkit.messageHandlers.aquarimo`; the answer comes back through
/// `window.__aquarimoReply(id, result, error)`. Only the site's own pages, in the main frame, are answered.
@MainActor
final class TankModel: NSObject, ObservableObject {
    @Published var unreachable = false
    let web: WKWebView

    private let health = HealthSource()
    private let calendar = CalendarSource()
    private let music = MusicListener()
    private let links = LinkSession()
    private let store = Store()

    override init() {
        let config = WKWebViewConfiguration()
        // The site knows the app by this, and offers what only the app can do.
        config.applicationNameForUserAgent = "AquarimoApp/\(Config.version)"
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default()
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        web.configuration.userContentController.add(WeakMessageHandler(self), name: "aquarimo")
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = Config.paper
        web.scrollView.backgroundColor = Config.paper
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.allowsBackForwardNavigationGestures = true
        #if DEBUG
        web.isInspectable = true
        #endif
        // The tank's own sound mixes with music the owner plays, rather than stopping it.
        try? AVAudioSession.sharedInstance().setCategory(.ambient)
        // A purchase that completes later (Ask to Buy, a renewal) is told to the server with the owner's cookie.
        store.onTransaction = { [weak self] id in
            guard let self else { return }
            Task { await ServerClient.claim(id, cookies: self.web.configuration.websiteDataStore.httpCookieStore) }
        }
        store.listen()
        load(Config.url("tank"))
    }

    func load(_ url: URL) {
        unreachable = false
        web.load(URLRequest(url: url))
    }

    func retry() {
        if let url = web.url, Config.isSite(url) { load(url) } else { load(Config.url("tank")) }
    }

    /// A universal link: a sign-in link or the tank. Anything else is not the app's to open.
    func open(_ url: URL) {
        guard Config.isSite(url) else { return }
        load(url)
    }

    func phase(_ phase: ScenePhase) {
        switch phase {
        case .active:
            music.start()
            event("foreground")
        case .background:
            music.stop()
            event("background")
        default:
            break
        }
    }

    private func event(_ name: String) {
        web.evaluateJavaScript("window.__aquarimoEvent && window.__aquarimoEvent('\(name)', null)")
    }

    // MARK: - the bridge

    fileprivate func receive(_ message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.host == Config.host,
              let body = message.body as? [String: Any],
              let id = body["id"] as? Int,
              let method = body["method"] as? String
        else { return }
        let params = body["params"] as? [String: Any] ?? [:]
        Task { @MainActor in
            do {
                reply(id, try await handle(method, params), nil)
            } catch let e as BridgeError {
                reply(id, nil, e.message)
            } catch {
                reply(id, nil, "failed")
            }
        }
    }

    private func handle(_ method: String, _ p: [String: Any]) async throws -> Any {
        switch method {
        case "app.info":
            return ["version": Config.version, "build": Config.build]
        case "health.request":
            return ["asked": try await health.request()]
        case "health.today":
            return await health.today()
        case "calendar.request":
            return ["granted": try await calendar.request()]
        case "calendar.busy":
            guard let from = p["from"] as? Double, let to = p["to"] as? Double else { throw BridgeError("bad_params") }
            return ["busy": calendar.busy(from: from, to: to)]
        case "music.today":
            return music.today()
        case "link.open":
            guard let s = p["url"] as? String, let url = URL(string: s), LinkSession.allowed(url) else { throw BridgeError("bad_params") }
            return ["callback": try await links.open(url).absoluteString]
        case "share.image":
            guard let image = p["image"] as? String else { throw BridgeError("bad_params") }
            let done = try await Share.image(dataURL: image, text: p["text"] as? String ?? "", url: p["url"] as? String ?? "")
            return ["completed": done]
        case "store.buy":
            guard let product = p["productId"] as? String, let token = p["appAccountToken"] as? String else { throw BridgeError("bad_params") }
            return ["transactionId": try await store.buy(productId: product, appAccountToken: token)]
        case "store.restore":
            return ["transactionIds": try await store.restore()]
        case "store.manage":
            try await store.manage()
            return [String: Any]()
        case "notify.request":
            return ["granted": await Notices.request()]
        case "notify.schedule":
            await Notices.schedule(p["items"] as? [[String: Any]] ?? [])
            return [String: Any]()
        default:
            throw BridgeError("unknown_method")
        }
    }

    private func reply(_ id: Int, _ result: Any?, _ error: String?) {
        func json(_ v: Any?) -> String {
            guard let v, let d = try? JSONSerialization.data(withJSONObject: v, options: [.fragmentsAllowed]) else { return "null" }
            return String(data: d, encoding: .utf8) ?? "null"
        }
        web.evaluateJavaScript("window.__aquarimoReply && window.__aquarimoReply(\(id), \(json(result)), \(json(error)))")
    }
}

// MARK: - navigation

extension TankModel: WKNavigationDelegate, WKUIDelegate {
    /// The site's pages stay in the app; any other address opens in Safari.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if ["about", "blob", "data"].contains(url.scheme ?? "") || Config.isSite(url) { return .allow }
        if action.targetFrame?.isMainFrame ?? true {
            await UIApplication.shared.open(url)
            return .cancel
        }
        return .allow
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { unreachable = true }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { unreachable = true }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    /// A link that asks for a new window opens in Safari.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { UIApplication.shared.open(url) }
        return nil
    }

    /// The account page confirms before it empties the tank or deletes the account; a web view shows no such dialog by itself.
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await Panels.confirm(message)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        await Panels.alert(message)
    }
}

extension TankModel: WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        receive(message)
    }
}

/// Holds the model weakly, since the web view's content controller keeps its handlers strongly.
@MainActor
final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    private weak var target: TankModel?
    init(_ target: TankModel) { self.target = target }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.receive(message)
    }
}

@MainActor
enum Panels {
    static func confirm(_ message: String) async -> Bool {
        guard let top = TopController.find() else { return false }
        return await withCheckedContinuation { cont in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in cont.resume(returning: false) })
            alert.addAction(UIAlertAction(title: "OK", style: .destructive) { _ in cont.resume(returning: true) })
            top.present(alert, animated: true)
        }
    }

    static func alert(_ message: String) async {
        guard let top = TopController.find() else { return }
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in cont.resume() })
            top.present(alert, animated: true)
        }
    }
}
