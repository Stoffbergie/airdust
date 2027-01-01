import ApplicationServices
import Foundation

/// How long WhatsApp may take for a key or a press before it is tried once more.
private let againSeconds = 0.4

/// A reaction to a message, or taking it back.
struct Reaction {
    let emoji: String
    let isOn: Bool
}

/// The same emoji can come with and without the sign that asks for its colored look.
private func isSame(_ one: String, _ other: String) -> Bool {
    func plain(_ emoji: String) -> String {
        String(String.UnicodeScalarView(clean(emoji).unicodeScalars.filter { $0.value != 0xFE0F }))
    }
    return plain(one) == plain(other)
}

/// What to do in the tray with the reactions WhatsApp offers for a message.
private enum Choice {
    case press(Element)
    case nothing
    case notOffered

    init(for reaction: Reaction, among offered: [Part]) {
        let own = offered.first { $0.element.isOn(kAXSelectedAttribute) }
        let isOwn = own.map { isSame($0.label, reaction.emoji) } ?? false
        if isOwn == reaction.isOn {
            self = .nothing
        } else if let wanted = offered.first(where: { isSame($0.label, reaction.emoji) }) {
            self = .press(wanted.element)
        } else {
            self = .notOffered
        }
    }
}

private func closeTray(in window: ChatWindow, of app: WhatsApp) {
    _ = try? app.assure(
        in: window.window, { if window.again().offersReactions { app.press(.escape) } },
        { !window.again().offersReactions })
}

/// Reacts to the newest message, or takes that back. WhatsApp opens its reactions for a key, closes
/// them when it wakes and hears a press on one only while it is awake, so all of it happens then.
func react(
    _ reaction: Reaction, to message: KnownMessage, in opened: OpenedChat, of app: WhatsApp
) throws {
    let window = try findEmptyBox(in: app)
    guard opened.isStillShown(in: window.again()), window.again().endsWith(message) else {
        throw Refusal("whatsapp_other_message")
    }
    var rightAt: Date?
    /// The box hears nothing after this until the conversation was opened again.
    defer {
        if rightAt != nil {
            closeTray(in: window, of: app)
            if app.isOutOfSight { try? closeChat(in: app) }
        }
    }
    var pressedAt: Date?
    var choice: Choice?
    /// Presses the key that opens the reactions of the newest message, if that is still the right one.
    func openTray(in now: ChatWindow) {
        if let rightAt, -rightAt.timeIntervalSinceNow < againSeconds { return }
        guard opened.isStillShown(in: now), now.endsWith(message), let box = now.composer?.box
        else { return }
        box.set(kAXFocusedAttribute, kCFBooleanTrue)
        guard box.isOn(kAXFocusedAttribute) else { return }
        rightAt = Date()
        app.press(.right)
    }
    /// Opens the reactions, and once they are there picks one.
    func step() {
        let now = window.again()
        if now.offersReactions {
            if let pressedAt, -pressedAt.timeIntervalSinceNow < againSeconds { return }
            let next = Choice(for: reaction, among: now.reactions)
            choice = next
            guard case .press(let wanted) = next else { return }
            pressedAt = Date()
            wanted.act(kAXPressAction)
        } else if pressedAt == nil {
            openTray(in: now)
        }
    }
    let isSettled = try app.whileAwake(window.window, step) {
        switch choice {
        case .nothing, .notOffered: true
        case .press: !window.again().offersReactions
        case nil: false
        }
    }
    if case .notOffered = choice { throw Refusal("whatsapp_not_offered") }
    if rightAt == nil { throw Refusal("whatsapp_other_message") }
    if !isSettled { throw Refusal("whatsapp_not_taken") }
}
