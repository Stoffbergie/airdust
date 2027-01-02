import ApplicationServices
import Foundation

private let searchSeconds = 2.0
/// Where nothing can be written there is no box to wait for.
private let boxSeconds = 0.8
/// WhatsApp puts back what the person had written there a moment after the box itself.
private let draftSeconds = 0.3

/// Looks for the box each time, as waking WhatsApp can put another one in its place.
private func focusSearch(in app: WhatsApp) throws -> Element {
    guard let window = ChatWindow(of: app) else { throw Refusal("whatsapp_no_window") }
    func findFocused() -> Element? {
        guard let box = window.again().searchBox, box.isOn(kAXFocusedAttribute) else { return nil }
        return box
    }
    _ = try app.assure(
        in: window.window, { app.press(.f, with: .maskCommand) }, { findFocused() != nil })
    guard let box = findFocused() else { throw Refusal("whatsapp_window_changed") }
    return box
}

/// Has WhatsApp search for some words, and lists what it found that can be the conversation.
private func search(for chat: Chat, by words: String, in app: WhatsApp) throws -> [Part] {
    let box = try focusSearch(in: app)
    app.type(words)
    guard becomesTrue(1, { clean(box.text(kAXValueAttribute)) == words }) else { return [] }
    let found = until(searchSeconds) { () -> [Part]? in
        let rows = ChatWindow(of: app)?.matches(for: chat, foundBy: words) ?? []
        return rows.isEmpty ? nil : rows
    }
    return found ?? []
}

/// Finds a conversation with WhatsApp's own search, while nothing of it is in sight.
private func find(_ chat: Chat, in app: WhatsApp) throws -> Part {
    for words in chat.searches.map(clean) {
        let found = try search(for: chat, by: words, in: app)
        if found.count > 1 { throw Refusal("whatsapp_same_name") }
        if let row = found.first { return row }
        try closeSearch(in: app)
    }
    throw Refusal("whatsapp_chat_not_found")
}

/// Opens a conversation that was found. WhatsApp has to be awake for that, as it hears no click
/// before, and stays so until there is a box to write in.
private func openFound(_ row: Part, in window: Element, of app: WhatsApp) throws {
    var openedAt: Date?
    let isOpen = try app.whileAwake(window, { row.element.act(kAXPressAction) }) {
        guard let shown = ChatWindow(of: app), !shown.title.isEmpty else { return false }
        let since = openedAt ?? Date()
        openedAt = since
        return shown.composer != nil || -since.timeIntervalSinceNow > boxSeconds
    }
    if !isOpen { throw Refusal("whatsapp_chat_not_found") }
}

/// Closes the open conversation, so that nothing new in it counts as read while nobody looks.
func closeChat(in app: WhatsApp) throws {
    guard let window = ChatWindow(of: app), !window.title.isEmpty || window.composer != nil
    else { return }
    let isClosed = try app.assure(
        in: window.window, { app.press(.w, with: [.maskCommand, .maskShift]) },
        {
            let now = window.again()
            return now.title.isEmpty && now.composer == nil
        })
    if !isClosed { throw Refusal("whatsapp_busy") }
}

/// Gives the search box the focus first, as Escape closes the open conversation otherwise.
private func closeSearch(in app: WhatsApp) throws {
    guard let window = ChatWindow(of: app), window.isSearching else { return }
    _ = try focusSearch(in: app)
    let isClosed = try app.assure(
        in: window.window, { app.press(.escape) }, { !window.again().isSearching })
    if !isClosed { throw Refusal("whatsapp_busy") }
}

/// The right conversation, open, and the name it was found under when it had to be looked for.
struct OpenedChat {
    let chat: Chat
    let window: ChatWindow
    let foundAs: String?

    func isStillShown(in now: ChatWindow) -> Bool { now.isShowing(chat, foundAs: foundAs) }
}

/// Has a conversation open while WhatsApp stays out of sight, and proves that it is the right one.
/// Does nothing more when it is open already.
func open(_ chat: Chat, in app: WhatsApp) throws -> OpenedChat {
    /// Only one that was left here by a task that broke off can be open while WhatsApp is out of sight.
    try closeEditor(in: app)
    guard let window = ChatWindow(of: app) else { throw Refusal("whatsapp_no_window") }
    if window.isChanging { throw Refusal("whatsapp_draft") }
    if window.composer != nil && window.isShowing(chat) {
        return OpenedChat(chat: chat, window: window, foundAs: nil)
    }
    try closeChat(in: app)
    try closeSearch(in: app)
    do {
        let row = try find(chat, in: app)
        try openFound(row, in: window.window, of: app)
        let hasDraftAt = Date(timeIntervalSinceNow: draftSeconds)
        try closeSearch(in: app)
        let opened = until(2) { () -> ChatWindow? in
            let now = window.again()
            return now.isShowing(chat, foundAs: row.label) ? now : nil
        }
        guard let opened else { throw Refusal("whatsapp_chat_not_found") }
        pause(hasDraftAt.timeIntervalSinceNow)
        return OpenedChat(chat: chat, window: opened, foundAs: row.label)
    } catch {
        try? closeChat(in: app)
        try? closeSearch(in: app)
        throw error
    }
}
