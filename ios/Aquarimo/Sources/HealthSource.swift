import HealthKit

/// Apple Health: the day's step count and time in daylight, read on the phone and nothing else.
/// Health never says whether the owner allowed reading; where they did not, it simply has no data.
@MainActor
final class HealthSource {
    private let store = HKHealthStore()
    private let types: Set<HKObjectType> = [HKQuantityType(.stepCount), HKQuantityType(.timeInDaylight)]

    /// Shows Health's own sheet, where the owner allows each kind. Returns whether Health exists on this device.
    func request() async throws -> Bool {
        guard HKHealthStore.isHealthDataAvailable() else { return false }
        try await store.requestAuthorization(toShare: [], read: types)
        return true
    }

    func today() async -> [String: Any] {
        let start = Calendar.current.startOfDay(for: Date())
        let steps = await sum(.stepCount, unit: .count(), from: start)
        let daylight = await sum(.timeInDaylight, unit: .minute(), from: start)
        return ["day": DayKey.today(), "steps": steps ?? NSNull(), "daylightMinutes": daylight ?? NSNull()]
    }

    private func sum(_ id: HKQuantityTypeIdentifier, unit: HKUnit, from start: Date) async -> Double? {
        guard HKHealthStore.isHealthDataAvailable() else { return nil }
        let type = HKQuantityType(id)
        let predicate = HKSamplePredicate.quantitySample(type: type, predicate: HKQuery.predicateForSamples(withStart: start, end: Date()))
        let query = HKStatisticsQueryDescriptor(predicate: predicate, options: .cumulativeSum)
        do {
            return try await query.result(for: store)?.sumQuantity()?.doubleValue(for: unit)
        } catch {
            return nil
        }
    }
}
