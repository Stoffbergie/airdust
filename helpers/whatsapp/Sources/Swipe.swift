import ApplicationServices
import Foundation

/// WhatsApp takes a swipe as a reply once it went this far, in steps as fast as a hand makes them.
private let swipePoints = 196
private let stepCount = 28
private let stepSeconds = 0.008
/// Has the window know where the pointer is before the swipe starts. At full pace WhatsApp missed
/// every swipe of 14 steps that came within 0.08 seconds. Waiting longer or taking smaller steps
/// each solved that, and both are used to be sure.
private let pointSeconds = 0.25
/// How long WhatsApp may take to show the quote before the swipe is tried again.
private let quoteSeconds = 0.6
private let maxSwipes = 3
/// How long WhatsApp takes to scroll.
private let scrollSeconds = 0.2
/// Gets about 170 messages back, and leaves Airdust time for the rest before it stops waiting.
private let searchSeconds = 18.0
/// At its edges the list can have something over the messages, such as a date.
private let edgePoints = 30.0
/// A message has to show this much of itself to be swiped.
private let inSightPoints = 16.0

/// Tells an event where in the window it is, which WhatsApp needs as the real pointer is elsewhere.
/// MacOS has no public way for that, so without this one nothing is swiped.
private let setWindowLocation: (@convention(c) (CGEvent, CGPoint) -> Void)? = {
    let anyLibrary = UnsafeMutableRawPointer(bitPattern: -2)
    guard let found = dlsym(anyLibrary, "CGEventSetWindowLocation") else { return nil }
    return unsafeBitCast(found, to: (@convention(c) (CGEvent, CGPoint) -> Void).self)
}()
/// The window an event is for. It has no public name either.
private let windowNumberField = CGEventField(rawValue: 51)

extension WhatsApp {
    /// Moves two fingers sideways over a place in WhatsApp's window. Only WhatsApp gets that: the
    /// pointer and the keyboard stay where the person has them.
    fileprivate func swipe(at point: CGPoint) {
        let processId = process.processIdentifier
        guard let setWindowLocation, let windowNumberField,
            let window = ShownWindow.all().first(where: { $0.processId == processId })
        else { return }
        func post(_ event: CGEvent?) {
            guard let event else { return }
            event.location = point
            let fields = [
                windowNumberField, .mouseEventWindowUnderMousePointer,
                .mouseEventWindowUnderMousePointerThatCanHandleThisEvent,
            ]
            for field in fields { event.setIntegerValueField(field, value: Int64(window.number)) }
            let origin = window.frame.origin
            setWindowLocation(event, CGPoint(x: point.x - origin.x, y: point.y - origin.y))
            event.postToPid(processId)
        }
        post(
            CGEvent(
                mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point,
                mouseButton: .left))
        pause(pointSeconds)
        for step in 0...stepCount {
            let phase: CGScrollPhase = step == 0 ? .began : step == stepCount ? .ended : .changed
            let points = phase == .ended ? 0 : swipePoints / stepCount
            let event = CGEvent(
                scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                wheel1: 0, wheel2: Int32(points), wheel3: 0)
            event?.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
            event?.setIntegerValueField(.scrollWheelEventScrollPhase, value: Int64(phase.rawValue))
            post(event)
            pause(stepSeconds)
        }
    }
}

/// Has the box answer any message of the conversation, by the swipe WhatsApp has for that. Scrolls
/// back to it first when it is not in sight. What the box then quotes still has to be checked.
func swipeToAnswer(
    _ message: KnownMessage, in opened: OpenedChat, _ window: ChatWindow, of app: WhatsApp
) throws {
    var swipedAt: Date?
    var swipeCount = 0
    var isMissing = false
    var isScrolledTo = false
    func step() {
        if let swipedAt, -swipedAt.timeIntervalSinceNow < quoteSeconds { return }
        let now = window.again()
        guard opened.isStillShown(in: now), let area = now.openArea else { return }
        switch now.find(message, among: opened.chat.messages) {
        case .none: isMissing = true
        case .further:
            if !now.scrollToOlder() { isMissing = true }
            pause(scrollSeconds)
        case .at(let bubble):
            guard let frame = bubble.frame else { return }
            let inSight = frame.intersection(area.insetBy(dx: 0, dy: edgePoints))
            if inSight.height < inSightPoints && !isScrolledTo {
                isScrolledTo = true
                bubble.act("AXScrollToVisible")
                return pause(scrollSeconds)
            }
            let target = inSight.isEmpty ? frame : inSight
            app.swipe(at: CGPoint(x: target.midX, y: target.midY))
            swipedAt = Date()
            swipeCount += 1
        }
    }
    func hasQuote() -> Bool { window.again().composer?.quote != nil }
    func hasGivenUp() -> Bool {
        guard !isMissing else { return true }
        guard swipeCount == maxSwipes, let swipedAt else { return false }
        return -swipedAt.timeIntervalSinceNow > quoteSeconds
    }
    _ = try app.whileAwake(window.window, atMost: searchSeconds, pace: 0, step) {
        hasQuote() || hasGivenUp()
    }
    if hasQuote() { return }
    throw Refusal(swipeCount == 0 ? "whatsapp_message_not_found" : "whatsapp_not_offered")
}
