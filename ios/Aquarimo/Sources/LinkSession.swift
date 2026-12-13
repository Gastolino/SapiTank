import AuthenticationServices
import UIKit

/// Linking Spotify or Google: providers refuse to sign in inside an app's web view, so the system's sign-in
/// sheet opens instead. The site's callback ends at aquarimo://linked, which the sheet hands back here.
@MainActor
final class LinkSession: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?

    /// Only the providers' own sign-in pages open in the sheet.
    static func allowed(_ url: URL) -> Bool {
        url.scheme == "https" && ["accounts.spotify.com", "accounts.google.com"].contains(url.host() ?? "")
    }

    func open(_ url: URL) async throws -> URL {
        try await withCheckedThrowingContinuation { cont in
            let s = ASWebAuthenticationSession(url: url, callbackURLScheme: "aquarimo") { callback, error in
                if let callback {
                    cont.resume(returning: callback)
                } else if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin {
                    cont.resume(throwing: BridgeError("cancelled"))
                } else {
                    cont.resume(throwing: BridgeError("failed"))
                }
            }
            s.presentationContextProvider = self
            session = s
            if !s.start() { cont.resume(throwing: BridgeError("failed")) }
        }
    }

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated { TopController.window ?? ASPresentationAnchor() }
    }
}
