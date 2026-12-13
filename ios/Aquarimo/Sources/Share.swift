import UIKit

/// A picture of the tank, handed to the system's share sheet, which reaches Instagram, TikTok, Messages, X and the rest.
@MainActor
enum Share {
    static func image(dataURL: String, text: String, url: String) async throws -> Bool {
        guard let comma = dataURL.firstIndex(of: ","),
              let data = Data(base64Encoded: String(dataURL[dataURL.index(after: comma)...])),
              let image = UIImage(data: data)
        else { throw BridgeError("bad_image") }
        guard let top = TopController.find() else { throw BridgeError("failed") }
        var items: [Any] = [image]
        if !text.isEmpty { items.append(text) }
        if let link = URL(string: url), link.scheme == "https" { items.append(link) }
        let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = top.view
        return await withCheckedContinuation { cont in
            sheet.completionWithItemsHandler = { _, completed, _, _ in cont.resume(returning: completed) }
            top.present(sheet, animated: true)
        }
    }
}
