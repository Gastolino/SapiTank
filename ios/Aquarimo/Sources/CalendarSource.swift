import EventKit

/// The phone's own calendars: only when the owner is busy today, never a title, a place or a guest.
/// What it reads is shown on the tank's notice board and is never sent to the server.
@MainActor
final class CalendarSource {
    private let store = EKEventStore()

    func request() async throws -> Bool {
        let granted = try await store.requestFullAccessToEvents()
        if granted { store.reset() }
        return granted
    }

    func busy(from: Double, to: Double) -> [[String: Double]] {
        guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else { return [] }
        let start = Date(timeIntervalSince1970: from / 1000)
        let end = Date(timeIntervalSince1970: to / 1000)
        // The page asks about the owner's day; nothing wider is read.
        guard end > start, end.timeIntervalSince(start) <= 36 * 3600 else { return [] }
        let events = store.events(matching: store.predicateForEvents(withStart: start, end: end, calendars: nil))
        return events
            .filter { !$0.isAllDay && $0.availability != .free }
            .map { e -> [String: Double] in
                let a = max(e.startDate, start).timeIntervalSince1970 * 1000
                let b = min(e.endDate, end).timeIntervalSince1970 * 1000
                return ["start": a, "end": b]
            }
            .filter { ($0["end"] ?? 0) > ($0["start"] ?? 0) }
    }
}
