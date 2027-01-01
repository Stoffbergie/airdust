import AppKit
import ApplicationServices

let whatsAppId = "net.whatsapp.WhatsApp"
/// How long WhatsApp may take to answer one question about its window.
private let answerSeconds: Float = 3
/// How long the person has to leave WhatsApp alone before it counts as not in use.
private let quietSeconds = 4.0
private let lockedKey = "CGSSessionScreenIsLocked"

/// Why something was not done, as Airdust knows it.
struct Refusal: Error {
    let reason: String
    init(_ reason: String) { self.reason = reason }
}

/// Lets macOS pass on what happened meanwhile, such as which app is in front.
func pause(_ seconds: Double) {
    let end = Date(timeIntervalSinceNow: seconds)
    repeat { RunLoop.main.run(mode: .default, before: end) } while Date() < end
}

/// Looks again every few milliseconds until something is there, or the time is up.
func until<Found>(_ seconds: Double, every interval: Double = 0.01, _ look: () -> Found?) -> Found? {
    let end = Date(timeIntervalSinceNow: seconds)
    while true {
        if let found = look() { return found }
        if Date() >= end { return nil }
        pause(interval)
    }
}

func becomesTrue(_ seconds: Double, _ isSo: () -> Bool) -> Bool {
    until(seconds) { isSo() ? true : nil } ?? false
}

/// The official WhatsApp app that runs on this Mac.
struct WhatsApp {
    let process: NSRunningApplication
    let root: Element

    init() throws {
        pause(0)
        let running = NSRunningApplication.runningApplications(withBundleIdentifier: whatsAppId)
        guard let process = running.first(where: { !$0.isTerminated }) else {
            throw Refusal("whatsapp_closed")
        }
        self.process = process
        root = Element(reference: AXUIElementCreateApplication(process.processIdentifier))
        AXUIElementSetMessagingTimeout(root.reference, answerSeconds)
    }

    /// Whether it runs without a Dock icon, where only Airdust uses its window.
    var isOutOfSight: Bool { process.activationPolicy != .regular && !process.isActive }

    private var isInUse: Bool {
        guard process.isActive, let anyInput = CGEventType(rawValue: ~0) else { return false }
        return CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyInput)
            < quietSeconds
    }

    /// Does nothing while the person uses WhatsApp, so that nothing changes under their hands.
    func requireFree() throws {
        let session = CGSessionCopyCurrentDictionary() as? [String: Any]
        if session?[lockedKey] as? Bool == true { throw Refusal("whatsapp_locked") }
        if isInUse || !isOutOfSight { throw Refusal("whatsapp_in_use") }
    }

    func setHidden(_ isHidden: Bool) {
        root.set(kAXHiddenAttribute, isHidden as CFBoolean)
    }

    /// Presses a key in WhatsApp only. It hears them while it is out of sight, unlike a click.
    func press(_ key: Key, with modifiers: CGEventFlags = []) {
        for isDown in [true, false] {
            post(key.rawValue, isDown: isDown, flags: isDown ? modifiers : [], words: nil)
        }
    }

    /// Types words in the box that has the focus, a few signs at a time as macOS takes no more.
    func type(_ words: String) {
        let signs = Array(words.utf16)
        for start in stride(from: 0, to: signs.count, by: 16) {
            let some = Array(signs[start..<min(start + 16, signs.count)])
            for isDown in [true, false] { post(0, isDown: isDown, flags: [], words: some) }
        }
    }

    private func post(_ key: CGKeyCode, isDown: Bool, flags: CGEventFlags, words: [UInt16]?) {
        guard let event = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: isDown) else {
            return
        }
        if let words { event.keyboardSetUnicodeString(stringLength: words.count, unicodeString: words) }
        event.flags = flags
        event.postToPid(process.processIdentifier)
    }
}

enum Key: CGKeyCode {
    case a = 0
    case f = 3
    case w = 13
    case enter = 36
    case delete = 51
    case escape = 53
    case left = 123
    case up = 126
}
