import ApplicationServices
import Foundation

/// WhatsApp drops these lines, but only counts text as typed when the box changes its height.
private let padding = "\n\n\n"
private let previewSeconds = 2.5
/// A long text is cut off above the box.
private let comparedInQuote = 40

/// Has the box listen to keys, without which nothing may be written in it. Looks for it each time,
/// as waking WhatsApp can put another one in its place.
private func focusBox(in window: ChatWindow, of app: WhatsApp) throws -> Element {
    func findBox() -> Element? { window.again().composer?.box }
    _ = try app.assure(
        in: window.window, { findBox()?.set(kAXFocusedAttribute, kCFBooleanTrue) },
        { findBox()?.isOn(kAXFocusedAttribute) == true })
    guard let box = findBox(), box.isOn(kAXFocusedAttribute) else {
        throw Refusal("whatsapp_window_changed")
    }
    return box
}

/// Empties the box by hand, as WhatsApp does not notice it otherwise. Tells whether that worked.
private func empty(_ window: ChatWindow, of app: WhatsApp) -> Bool {
    let isEmpty = try? app.assure(
        in: window.window,
        {
            guard let box = window.again().composer?.box else { return }
            box.set(kAXFocusedAttribute, kCFBooleanTrue)
            guard box.isOn(kAXFocusedAttribute) else { return }
            app.press(.a, with: .maskCommand)
            app.press(.delete)
        }, { window.again().composer.map { clean($0.text).isEmpty } ?? false })
    return isEmpty ?? false
}

/// What a text is for the conversation.
enum Purpose {
    case new
    case answer(KnownMessage)
    case change(KnownMessage, from: String)
}

/// Goes back to an empty box without a quote, by the key that closes either.
private func leave(_ window: ChatWindow, of app: WhatsApp) -> Bool {
    func isLeft() -> Bool {
        let now = window.again()
        return now.isChanging || now.composer?.quote != nil
    }
    guard isLeft(), let box = window.again().composer?.box else { return true }
    let isBack = try? app.assure(
        in: window.window,
        {
            box.set(kAXFocusedAttribute, kCFBooleanTrue)
            if isLeft() && box.isOn(kAXFocusedAttribute) { app.press(.escape) }
        }, { !isLeft() })
    return isBack ?? false
}

/// Takes our own text out of the box that an earlier try left there.
func clearLeft(_ text: String, in app: WhatsApp) {
    guard let shown = ChatWindow(of: app), let composer = shown.composer,
        clean(composer.text) == clean(text)
    else { return }
    guard empty(shown, of: app), leave(shown, of: app) else { return }
    _ = becomesTrue(1) { shown.again().composer?.hasSendButton != true }
}

/// Whether the quote above the box has the words of a message, after who wrote it.
private func isQuote(_ quote: String, of message: KnownMessage) -> Bool {
    let hasLetters = message.words.contains { $0.isLetter || $0.isNumber }
    let shown = hasLetters ? toComparable(quote) : clean(quote)
    guard message.words.count > comparedInQuote else { return shown.hasSuffix(message.words) }
    return shown.contains(message.words.prefix(comparedInQuote))
}

/// Whether the box quotes a message. One without words is known by its place, where only one right
/// beside it could be taken instead.
private func isQuoting(_ message: KnownMessage, of chat: Chat, in window: ChatWindow) -> Bool {
    guard let quote = window.composer?.quote else { return false }
    if !message.words.isEmpty { return isQuote(quote, of: message) }
    guard let place = chat.messages.firstIndex(where: { $0.id == message.id }) else { return false }
    let beside = chat.messages.indices.filter { $0 != place && abs($0 - place) <= 2 }
    return !beside.contains {
        !chat.messages[$0].words.isEmpty && isQuote(quote, of: chat.messages[$0])
    }
}

/// Has the box answer a message or change the newest one, and proves that it took the right one.
/// WhatsApp has arrow keys for the newest message, which it hears without being woken.
private func prepare(
    _ purpose: Purpose, in window: ChatWindow, of opened: OpenedChat, _ app: WhatsApp
) throws {
    switch purpose {
    case .new: return
    case .answer(let message):
        let isNewest = opened.chat.messages.first?.id == message.id
        if isNewest && !message.words.isEmpty && window.again().endsWith(message) {
            _ = try app.assure(
                in: window.window, { app.press(.left) }, { window.again().composer?.quote != nil })
        } else {
            try swipeToAnswer(message, in: opened, window, of: app)
        }
        if !isQuoting(message, of: opened.chat, in: window.again()) {
            throw Refusal("whatsapp_other_message")
        }
    case .change(let message, let original):
        guard window.again().endsWith(message) else { throw Refusal("whatsapp_other_message") }
        _ = try app.assure(in: window.window, { app.press(.up) }, { window.again().isChanging })
        let isRight = becomesTrue(1) {
            toComparable(window.again().composer?.text ?? "") == original
        }
        if !isRight { throw Refusal("whatsapp_other_message") }
    }
}

/// Whether the box still answers or changes what it was prepared for. While a message is changed
/// WhatsApp shows neither the name of the chat nor its messages. That it is the right one was proven
/// right before, and then by the words of the message that came in the box.
private func isPrepared(_ purpose: Purpose, in window: ChatWindow) -> Bool {
    switch purpose {
    case .new: window.composer?.quote == nil && !window.isChanging
    case .answer: window.composer?.quote != nil && !window.isChanging
    case .change: window.isChanging
    }
}

/// Finds the open conversation with nothing begun in its box.
func findEmptyBox(in app: WhatsApp) throws -> ChatWindow {
    let found = until(1) { () -> ChatWindow? in
        let window = ChatWindow(of: app)
        return window?.composer == nil ? nil : window
    }
    guard let found, let composer = found.composer else { throw Refusal("whatsapp_read_only") }
    guard clean(composer.text).isEmpty, !composer.hasSendButton, composer.quote == nil else {
        throw Refusal("whatsapp_draft")
    }
    return found
}

/// Whether nothing of the person would be lost by writing in the box.
private func holdsNothingElse(_ box: Element, for purpose: Purpose) -> Bool {
    guard let words = box.readWritten() else { return false }
    if case .change(_, let original) = purpose { return toComparable(words) == original }
    return clean(words).isEmpty
}

/// Writes a text in the box, and proves that it stands there.
private func write(_ text: String, in box: Element, of window: ChatWindow) throws {
    box.set(kAXValueAttribute, (text + padding) as CFString)
    let isWritten = becomesTrue(2) {
        clean(box.text(kAXValueAttribute)) == clean(text)
            && window.again().composer?.hasSendButton == true
    }
    guard isWritten else { throw Refusal("whatsapp_not_typed") }
    if text.contains("://") { waitForPreview(around: box) }
}

/// Leaves nothing of ours in the box. Tells whether that is certain.
private func takeBack(
    _ text: String, from window: ChatWindow, of opened: OpenedChat, in app: WhatsApp
) -> Bool {
    let now = window.again()
    guard now.isChanging || opened.isStillShown(in: now) else { return false }
    guard let words = now.composer?.box.readWritten() else { return false }
    let isOurs = clean(words) == clean(text)
    if isOurs && (app.process.isActive || !empty(window, of: app)) { return false }
    return leave(window, of: app) && window.again().composer?.box.readWritten().map(clean) == ""
}

/// Sends a text in the open conversation, once. Everything that can go wrong before Return leaves
/// the box empty again. After Return the message can be on its way, whatever happens then.
func send(
    _ text: String, as purpose: Purpose, to opened: OpenedChat, in app: WhatsApp,
    progress: inout Progress
) throws {
    let window = try findEmptyBox(in: app)
    guard opened.isStillShown(in: window) else { throw Refusal("whatsapp_in_use") }
    try app.requireFree()
    var hasWritten = false
    defer {
        if !progress.mayBeSent {
            progress.isLeft =
                hasWritten
                ? !takeBack(text, from: window, of: opened, in: app) : !leave(window, of: app)
        }
    }
    _ = try focusBox(in: window, of: app)
    try prepare(purpose, in: window, of: opened, app)
    let box = try focusBox(in: window, of: app)
    guard holdsNothingElse(box, for: purpose), isPrepared(purpose, in: window.again()) else {
        throw Refusal("whatsapp_draft")
    }
    hasWritten = true
    try write(text, in: box, of: window)
    try app.requireFree()
    let now = window.again()
    let isOurs =
        isPrepared(purpose, in: now) && (now.isChanging || opened.isStillShown(in: now))
        && box.isOn(kAXFocusedAttribute) && clean(box.text(kAXValueAttribute)) == clean(text)
    guard isOurs else { throw Refusal("whatsapp_in_use") }
    progress.mayBeSent = true
    app.press(.enter)
    if !becomesTrue(2, { isTaken(purpose, from: box, in: window) }) {
        progress.isLeft = !takeBack(text, from: window, of: opened, in: app)
        throw Refusal("whatsapp_not_taken")
    }
}

/// Whether WhatsApp took the text. After a change the conversation is gone for a moment, and it is
/// only done once that is back.
private func isTaken(_ purpose: Purpose, from box: Element, in window: ChatWindow) -> Bool {
    guard case .change = purpose else { return clean(box.text(kAXValueAttribute)).isEmpty }
    let now = window.again()
    return !now.isChanging && !now.title.isEmpty && now.composer != nil
}

/// A link gets its preview a moment after it was written, and goes out without one before that.
private func waitForPreview(around box: Element) {
    func countParts() -> Int {
        box.element(kAXParentAttribute)?.elements(kAXChildrenAttribute).count ?? 0
    }
    let before = countParts()
    _ = becomesTrue(previewSeconds) { countParts() > before }
}
