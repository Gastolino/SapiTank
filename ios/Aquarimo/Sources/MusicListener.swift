import AVFoundation

/// Minutes another app (Spotify, Apple Music, a podcast player) played sound while Aquarimo was open, today.
/// It learns only that something played, never what; the count stays on the phone until the tank asks for it.
@MainActor
final class MusicListener {
    private var timer: Timer?
    private let step: TimeInterval = 15
    private let defaults = UserDefaults.standard

    func start() {
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: step, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }

    private func tick() {
        guard AVAudioSession.sharedInstance().isOtherAudioPlaying else { return }
        let day = DayKey.today()
        let seconds = (defaults.string(forKey: "music.day") == day ? defaults.double(forKey: "music.seconds") : 0) + step
        defaults.set(day, forKey: "music.day")
        defaults.set(seconds, forKey: "music.seconds")
    }

    func today() -> [String: Any] {
        let day = DayKey.today()
        let seconds = defaults.string(forKey: "music.day") == day ? defaults.double(forKey: "music.seconds") : 0
        return ["day": day, "minutes": seconds / 60]
    }
}
