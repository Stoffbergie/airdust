import ApplicationServices
import Foundation

/// Long enough for something that is in sight already.
private let awakeSeconds = 1.5
/// WhatsApp may not hear the first click, and a second one does no harm.
private let tryAgainSeconds = 0.05
private let heardSeconds = 0.35
/// What was pressed before WhatsApp woke may only be heard then, and Escape twice closes a chat.
private let lateSeconds = 0.15

extension WhatsApp {
    /// Wakes WhatsApp, tries something until it worked, and has it hidden again. Its window goes
    /// under the one the person looks at first, and back to its place afterwards.
    func whileAwake(
        _ window: Element, atMost seconds: Double = awakeSeconds, pace: Double = tryAgainSeconds,
        startsAfter: Double = 0,
        _ act: () -> Void, _ isDone: () -> Bool
    ) throws -> Bool {
        try requireFree()
        guard let place = HidingPlace.find(for: self) else { throw Refusal("whatsapp_uncovered") }
        let home = Frame(of: window)
        Frame(place).give(to: window)
        setHidden(true)
        setHidden(false)
        defer {
            if !process.isActive { setHidden(true) }
            _ = becomesTrue(1) {
                home.give(to: window)
                return Frame(of: window).isSame(as: home)
            }
        }
        var tryAgainAt = Date(timeIntervalSinceNow: startsAfter)
        let isFree = until(seconds, every: 0) { () -> Bool? in
            if process.isActive || !HidingPlace.isCovering(self) { return false }
            if isDone() { return true }
            if Date() >= tryAgainAt {
                act()
                tryAgainAt = Date(timeIntervalSinceNow: pace)
            }
            return nil
        }
        if isFree == false { throw Refusal("whatsapp_uncovered") }
        return isFree == true
    }

    /// Does something that WhatsApp mostly hears while it is hidden. A while after it was last
    /// awake it can stop listening, which only shows in that nothing happens, and then it is woken.
    func assure(in window: Element, _ act: () -> Void, _ isDone: () -> Bool) throws -> Bool {
        if isDone() { return true }
        try requireFree()
        act()
        if becomesTrue(heardSeconds, isDone) { return true }
        return try whileAwake(window, pace: heardSeconds, startsAfter: lateSeconds, act, isDone)
    }
}
