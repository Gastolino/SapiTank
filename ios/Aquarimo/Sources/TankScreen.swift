import SwiftUI
import WebKit

/// The tank, edge to edge; the page keeps clear of the notch and the home bar itself.
struct TankScreen: View {
    @ObservedObject var model: TankModel

    var body: some View {
        ZStack {
            Color(Config.paper).ignoresSafeArea()
            WebViewHost(web: model.web).ignoresSafeArea()
            if model.unreachable { Unreachable(retry: model.retry) }
        }
    }
}

struct WebViewHost: UIViewRepresentable {
    let web: WKWebView
    func makeUIView(context: Context) -> WKWebView { web }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

/// What the app shows when the site cannot be reached, so the owner is never left with a blank screen.
struct Unreachable: View {
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            Text("THE TANK CANNOT BE REACHED")
            Text("Check your connection, then try again.")
                .font(.system(.footnote, design: .monospaced))
                .opacity(0.8)
            Button("TRY AGAIN", action: retry)
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .foregroundStyle(Color(Config.paper))
                .background(Color(Config.ink))
        }
        .font(.system(.body, design: .monospaced))
        .foregroundStyle(Color(Config.ink))
        .multilineTextAlignment(.center)
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(Config.paper))
    }
}
