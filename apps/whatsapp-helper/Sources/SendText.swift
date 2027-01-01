import ApplicationServices
import Foundation

/// WhatsApp drops these lines, but only counts text as typed when the box changes its height.
private let padding = "\n\n\n"
private let previewSeconds = 2.5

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

/// Takes our own text out of the box that an earlier try left there.
func clearLeft(_ text: String, in app: WhatsApp) {
    guard let shown = ChatWindow(of: app), let composer = shown.composer,
        clean(composer.text) == clean(text)
    else { return }
    guard empty(shown, of: app) else { return }
    _ = becomesTrue(1) { shown.again().composer?.hasSendButton != true }
}

/// Empties the box while it has our text. Tells whether nothing of it is left there for certain.
private func takeBack(_ text: String, from window: ChatWindow, of app: WhatsApp) -> Bool {
    guard let words = window.again().composer?.box.value(kAXValueAttribute).map(Element.text) else { return false }
    if clean(words).isEmpty { return true }
    return clean(words) == text && !app.process.isActive && empty(window, of: app)
}

/// Sends a text in the open conversation, once. Everything that can go wrong before Return leaves
/// the box empty again. After Return the message can be on its way, whatever happens then.
func send(_ text: String, to opened: OpenedChat, in app: WhatsApp, progress: inout Progress) throws {
    let window = opened.window.again()
    guard let composer = until(1, { window.again().composer }) else {
        throw Refusal("whatsapp_read_only")
    }
    guard clean(composer.text).isEmpty, !composer.hasSendButton, composer.closeQuote == nil else {
        throw Refusal("whatsapp_draft")
    }
    try app.requireFree()
    let wanted = clean(text)
    let box = try focusBox(in: window, of: app)
    defer {
        if !progress.mayBeSent { progress.isLeft = !takeBack(wanted, from: window, of: app) }
    }
    box.set(kAXValueAttribute, (text + padding) as CFString)
    let isWritten = becomesTrue(2) {
        clean(box.text(kAXValueAttribute)) == wanted && window.again().composer?.hasSendButton == true
    }
    guard isWritten else { throw Refusal("whatsapp_not_typed") }
    if text.contains("://") { waitForPreview(around: box) }
    try app.requireFree()
    let isOurs =
        opened.isStillShown(in: window.again()) && box.isOn(kAXFocusedAttribute)
        && clean(box.text(kAXValueAttribute)) == wanted
    guard isOurs else { throw Refusal("whatsapp_in_use") }
    progress.mayBeSent = true
    app.press(.enter)
    if !becomesTrue(2, { clean(box.text(kAXValueAttribute)).isEmpty }) {
        progress.isLeft = !empty(window, of: app)
        throw Refusal("whatsapp_not_taken")
    }
}

/// A link gets its preview a moment after it was written, and goes out without one before that.
private func waitForPreview(around box: Element) {
    func countParts() -> Int {
        box.element(kAXParentAttribute)?.elements(kAXChildrenAttribute).count ?? 0
    }
    let before = countParts()
    _ = becomesTrue(previewSeconds) { countParts() > before }
}
