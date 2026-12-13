// The Aquarimo app: the site's tank in a full-screen web view, with what only
// an iPhone can add to it (see TankModel and the bridge).
import SwiftUI

@main
struct AquarimoApp: App {
    @StateObject private var model = TankModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            TankScreen(model: model)
                .preferredColorScheme(.dark)
                // Sign-in links and links to the tank open here, as universal links.
                .onOpenURL { model.open($0) }
        }
        .onChange(of: phase) { _, now in model.phase(now) }
    }
}
