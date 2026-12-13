import StoreKit
import UIKit
import WebKit

/// The subscription that gives the fish its mind, sold through the App Store with StoreKit 2.
/// Each purchase carries the owner's app account token, which the server gives, so the server knows whose it is.
@MainActor
final class Store {
    var onTransaction: ((UInt64) -> Void)?
    private var updates: Task<Void, Never>?

    /// Purchases that finish outside a purchase call: Ask to Buy approved later, renewals, a purchase on another device.
    func listen() {
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                guard case .verified(let t) = result else { continue }
                await t.finish()
                self?.onTransaction?(t.id)
            }
        }
    }

    func buy(productId: String, appAccountToken: String) async throws -> String {
        guard let account = UUID(uuidString: appAccountToken) else { throw BridgeError("bad_params") }
        guard let product = try await Product.products(for: [productId]).first else { throw BridgeError("no_product") }
        switch try await product.purchase(options: [.appAccountToken(account)]) {
        case .success(let verification):
            guard case .verified(let t) = verification else { throw BridgeError("unverified") }
            await t.finish()
            return String(t.id)
        case .userCancelled:
            throw BridgeError("cancelled")
        case .pending:
            throw BridgeError("pending")
        @unknown default:
            throw BridgeError("failed")
        }
    }

    func restore() async throws -> [String] {
        try await AppStore.sync()
        var ids: [String] = []
        for await result in Transaction.currentEntitlements {
            if case .verified(let t) = result, t.productType == .autoRenewable { ids.append(String(t.id)) }
        }
        return ids
    }

    func manage() async throws {
        guard let scene = TopController.window?.windowScene else { throw BridgeError("failed") }
        try await AppStore.showManageSubscriptions(in: scene)
    }
}

/// Tells the server of a transaction with the owner's own session, taken from the web view's cookies.
enum ServerClient {
    @MainActor
    static func claim(_ id: UInt64, cookies: WKHTTPCookieStore) async {
        let mine = await cookies.allCookies().filter { $0.domain == Config.host || $0.domain == ".\(Config.host)" }
        guard !mine.isEmpty else { return }
        var req = URLRequest(url: Config.url("api/appstore/claim"))
        req.httpMethod = "POST"
        req.allHTTPHeaderFields = HTTPCookie.requestHeaderFields(with: mine)
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["transactionId": String(id)])
        _ = try? await URLSession.shared.data(for: req)
    }
}
