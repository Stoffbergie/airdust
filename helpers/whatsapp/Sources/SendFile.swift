import AppKit
import ApplicationServices
import Foundation

/// WhatsApp opens its editor within a second when it heard that something was pasted.
private let heardSeconds = 1.0
private let editorSeconds = 8.0
/// A paste that was not heard before WhatsApp woke may still be heard then.
private let lateSeconds = 1.0
/// WhatsApp takes the file from the clipboard a moment after its editor is open.
private let takingSeconds = 1.5
private let sentSeconds = 8.0

/// The clipboard with a file on it, and what the person had there before.
private struct LentClipboard {
    private let board = NSPasteboard.general
    private let kept: [NSPasteboardItem]
    private let changeCount: Int

    init(with file: URL) {
        kept = (board.pasteboardItems ?? []).map { item in
            let copy = NSPasteboardItem()
            for type in item.types {
                if let data = item.data(forType: type) { copy.setData(data, forType: type) }
            }
            return copy
        }
        board.clearContents()
        board.writeObjects([file as NSURL])
        changeCount = board.changeCount
    }

    /// Whether nobody copied anything since.
    var isOurs: Bool { board.changeCount == changeCount }

    func giveBack() {
        guard isOurs else { return }
        board.clearContents()
        if !kept.isEmpty { board.writeObjects(kept) }
    }
}

/// Closes the editor for files and what is in it. WhatsApp only hears that while it is awake.
func closeEditor(in app: WhatsApp) throws {
    guard let window = ChatWindow(of: app), window.hasEditor else { return }
    let isClosed = try app.whileAwake(
        window.window, pace: 0.4, { _ = window.again().closeEditorButton?.act(kAXPressAction) },
        { !window.again().hasEditor })
    if !isClosed { throw Refusal("whatsapp_busy") }
}

/// Pastes a file in the open conversation, which opens an editor with only that file in it.
private func paste(_ file: URL, in window: ChatWindow, of opened: OpenedChat, _ app: WhatsApp) throws
{
    _ = try focusBox(in: window, of: app)
    let clipboard = LentClipboard(with: file)
    defer { clipboard.giveBack() }
    try app.requireFree()
    guard opened.isStillShown(in: window.again()), clipboard.isOurs else {
        throw Refusal("whatsapp_in_use")
    }
    app.press(.v, with: .maskCommand)
    let hasEditor = { window.again().hasEditor }
    let isOpen =
        try becomesTrue(heardSeconds, hasEditor)
        || app.whileAwake(
            window.window, atMost: editorSeconds, pace: editorSeconds, startsAfter: lateSeconds,
            { if clipboard.isOurs { app.press(.v, with: .maskCommand) } }, hasEditor)
    if isOpen { pause(takingSeconds) }
    guard clipboard.isOurs else { throw Refusal("whatsapp_in_use") }
    guard isOpen else { throw Refusal("whatsapp_file_refused") }
}

/// Whether the editor sends to this conversation only. It names someone in full, by the first word
/// or by number, and the person themself as "You".
private func isAddressed(_ window: ChatWindow, to opened: OpenedChat) -> Bool {
    guard window.recipients.count == 1, let name = window.recipients.first else { return false }
    let chat = opened.chat
    if chat.isSelf || isNumber(name, chat.phone) { return true }
    let known = (chat.names + chat.searches + [opened.window.title]).map(clean)
    return !name.isEmpty && known.contains { $0 == name || $0.hasPrefix(name + " ") }
}

/// Sends a file in the open conversation, once. Everything that can go wrong before Return closes
/// the editor again. After Return the file can be on its way, whatever happens then.
func send(
    fileAt path: String, to opened: OpenedChat, in app: WhatsApp, progress: inout Progress
) throws {
    let window = try findEmptyBox(in: app)
    defer {
        if window.again().hasEditor {
            try? closeEditor(in: app)
            progress.isLeft = window.again().hasEditor
        }
    }
    try paste(URL(fileURLWithPath: path), in: window, of: opened, app)
    let editor = window.again()
    guard editor.hasEditor, !editor.hasSeveralFiles else { throw Refusal("whatsapp_in_use") }
    guard isAddressed(editor, to: opened) else { throw Refusal("whatsapp_other_recipient") }
    try app.requireFree()
    progress.mayBeSent = true
    app.press(.enter)
    if !becomesTrue(sentSeconds, { !window.again().hasEditor }) {
        throw Refusal("whatsapp_file_refused")
    }
}
