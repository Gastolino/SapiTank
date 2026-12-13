import Foundation
import UIKit

/// Where the site is, from the build setting AQUARIMO_BASE_URL (Info.plist's AquarimoBaseURL).
enum Config {
    static let base: URL = {
        let s = Bundle.main.object(forInfoDictionaryKey: "AquarimoBaseURL") as? String ?? "https://aquarimo.com"
        return URL(string: s) ?? URL(string: "https://aquarimo.com")!
    }()

    static var host: String { base.host() ?? "aquarimo.com" }

    static let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    static let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0"

    static func url(_ path: String) -> URL { base.appendingPathComponent(path) }

    /// Whether an address is the site's own, which the web view keeps and the bridge answers.
    static func isSite(_ url: URL) -> Bool { url.scheme == base.scheme && url.host() == host }

    /// The tank's paper and ink, as the site draws them.
    static let paper = UIColor(red: 0x15 / 255, green: 0x10 / 255, blue: 0x1E / 255, alpha: 1)
    static let ink = UIColor(red: 0xDB / 255, green: 0xE9 / 255, blue: 0xCF / 255, alpha: 1)
}

/// The owner's own date, as YYYY-MM-DD, which the page's cursors use.
enum DayKey {
    static func today(_ date: Date = Date()) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }
}

/// A refusal the bridge sends back to the page, in the page's words ("cancelled", "failed", ...).
struct BridgeError: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

@MainActor
enum TopController {
    static var window: UIWindow? {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    }

    static func find() -> UIViewController? {
        var vc = window?.rootViewController
        while let next = vc?.presentedViewController { vc = next }
        return vc
    }
}
