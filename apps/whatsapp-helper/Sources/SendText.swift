import ApplicationServices
import Foundation

/// WhatsApp drops these lines, but only counts text as typed when the box changes its height.
private let padding = "\n\n\n"
private let previewSeconds = 2.5

/// Has the box listen to keys, without which nothing may be written in it.
private func focus(_ box: Element, in window: Element, of app: WhatsApp) throws {
    let isListening = try app.assure(
        in: window, { box.set(kAXFocusedAttribute, kCFBooleanTrue) },
        { box.isOn(kAXFocusedAttribute) })
    if !isListening { throw Refusal("whatsapp_window_changed") }
}

/// Empties the box by hand, as WhatsApp does not notice it otherwise. Tells whether that worked.
private func empty(_ box: Element, in window: Element, of app: WhatsApp) -> Bool {
    let isEmpty = try? app.assure(
        in: window,
        {
            box.set(kAXFocusedAttribute, kCFBooleanTrue)
            guard box.isOn(kAXFocusedAttribute) else { return }
            app.press(.a, with: .maskCommand)
            app.press(.delete)
        }, { clean(box.text(kAXValueAttribute)).isEmpty })
    return isEmpty ?? false
}

/// Takes our own text out of the box that an earlier try left there.
func clearLeft(_ text: String, in app: WhatsApp) {
    guard let shown = ChatWindow(of: app), let composer = shown.composer,
        clean(composer.text) == clean(text)
    else { return }
    guard empty(composer.box, in: shown.window, of: app) else { return }
    _ = becomesTrue(1) { shown.again().composer?.hasSendButton != true }
}

/// Empties the box while it has our text. Tells whether nothing of it is left there for certain.
private func takeBack(_ text: String, from box: Element, in window: Element, of app: WhatsApp) -> Bool {
    guard let words = box.value(kAXValueAttribute).map(Element.text) else { return false }
    if clean(words).isEmpty { return true }
    return clean(words) == text && !app.process.isActive && empty(box, in: window, of: app)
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
    let box = composer.box
    let wanted = clean(text)
    try focus(box, in: window.window, of: app)
    defer {
        if !progress.mayBeSent { progress.isLeft = !takeBack(wanted, from: box, in: window.window, of: app) }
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
        progress.isLeft = !empty(box, in: window.window, of: app)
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
