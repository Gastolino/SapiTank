import UserNotifications

/// Local notices the tank schedules when it goes to the background, such as the hour the fish will look hungry.
/// There is no server push: the page works out the hour from its own copy of the world.
enum Notices {
    static func request() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
    }

    /// Replaces every notice the tank scheduled before with these.
    static func schedule(_ items: [[String: Any]]) async {
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()
        let status = await center.notificationSettings().authorizationStatus
        guard status == .authorized || status == .provisional else { return }
        for item in items.prefix(8) {
            guard let id = item["id"] as? String, id.count <= 32,
                  let at = item["at"] as? Double,
                  let title = item["title"] as? String,
                  let body = item["body"] as? String
            else { continue }
            let wait = at / 1000 - Date().timeIntervalSince1970
            guard wait > 60 else { continue }
            let content = UNMutableNotificationContent()
            content.title = String(title.prefix(80))
            content.body = String(body.prefix(200))
            content.sound = .default
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false)
            try? await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
        }
    }
}
