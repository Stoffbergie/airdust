import ApplicationServices
import Foundation

/// Something to do in WhatsApp, one line of JSON each.
struct Task: Decodable {
    enum Kind: String, Decodable { case access, text, answer, change, react, file, open, close }
    let kind: Kind
    let chat: Chat?
    let text: String?
    /// Where the file is that a task sends.
    let path: String?
    /// The message that an answer quotes, or that a change is for.
    let messageId: String?
    /// The text a changed message has until then.
    let original: String?
    let emoji: String?
    let isOn: Bool?
    /// Whether an earlier try can have left the text in WhatsApp's box.
    let mayBeLeft: Bool?
}

/// How far a task came, also when it broke off.
struct Progress {
    /// Becomes true right before the press after which a message can be on its way.
    var mayBeSent = false
    /// Whether what was written still stands in WhatsApp, where the person can send it.
    var isLeft = false
}

/// Without a reason everything was done.
struct Answer: Encodable {
    var isAllowed: Bool?
    var reason: String?
    var mayBeSent = false
    var isLeft = false
    var tookMs = 0
}

/// Finds the message a task is for, which keys only reach when it is the newest.
private func findNewest(for task: Task, in chat: Chat) throws -> KnownMessage {
    guard let message = chat.messages.first, message.id == task.messageId, !message.words.isEmpty
    else { throw Refusal("whatsapp_other_message") }
    return message
}

private func findPurpose(of task: Task, in chat: Chat) throws -> Purpose {
    if task.kind == .text { return .new }
    if task.kind == .answer {
        guard let message = chat.messages.first(where: { $0.id == task.messageId }) else {
            throw Refusal("whatsapp_message_not_found")
        }
        return .answer(message)
    }
    let message = try findNewest(for: task, in: chat)
    return .change(message, from: toComparable(task.original ?? ""))
}

/// Opens a conversation. One that was open may be scrolled up, and shows its newest messages again
/// once it was closed.
private func openAtNewest(_ chat: Chat, for task: Task, in app: WhatsApp) throws -> OpenedChat {
    let opened = try open(chat, in: app)
    let startsAtNewest = task.kind == .answer || task.kind == .change || task.kind == .react
    guard startsAtNewest, let newest = chat.messages.first, !opened.window.again().endsWith(newest)
    else { return opened }
    try closeChat(in: app)
    return try open(chat, in: app)
}

private func run(_ task: Task, progress: inout Progress) throws {
    guard AXIsProcessTrusted() else { throw Refusal("whatsapp_no_access") }
    let app = try WhatsApp()
    try app.requireFree()
    if task.kind == .close { return try closeChat(in: app) }
    guard let given = task.chat else { throw Refusal("whatsapp_chat_not_found") }
    let chat = Chat(
        names: given.names, phone: given.phone, searches: given.searches, isSelf: given.isSelf,
        hasNamesake: given.hasNamesake, longerNames: given.longerNames,
        messages: given.messages.map(\.comparable))
    let opened = try openAtNewest(chat, for: task, in: app)
    let leavesDeafBox = task.kind == .change || task.kind == .file
    /// After a change or a file the box hears nothing until the conversation was opened again.
    defer { if leavesDeafBox, app.isOutOfSight { try? closeChat(in: app) } }
    if task.kind == .react, let emoji = task.emoji, let isOn = task.isOn {
        let message = try findNewest(for: task, in: chat)
        return try react(Reaction(emoji: emoji, isOn: isOn), to: message, in: opened, of: app)
    }
    if task.kind == .file, let path = task.path {
        return try send(fileAt: path, to: opened, in: app, progress: &progress)
    }
    guard let text = task.text else { return }
    let purpose = try findPurpose(of: task, in: chat)
    if task.mayBeLeft == true { clearLeft(text, in: app) }
    try send(text, as: purpose, to: opened, in: app, progress: &progress)
}

private func answer(_ line: String) -> Answer {
    guard let task = try? JSONDecoder().decode(Task.self, from: Data(line.utf8)) else {
        return Answer(reason: "whatsapp_window_changed")
    }
    if task.kind == .access { return Answer(isAllowed: AXIsProcessTrusted()) }
    let start = Date()
    var progress = Progress()
    var result = Answer()
    do {
        try run(task, progress: &progress)
    } catch {
        result.reason = (error as? Refusal)?.reason ?? "whatsapp_window_changed"
    }
    result.mayBeSent = progress.mayBeSent
    result.isLeft = progress.isLeft
    result.tookMs = Int(Date().timeIntervalSince(start) * 1000)
    return result
}

/// Waits for the next task in the background, so that nothing runs while there is none.
Thread.detachNewThread {
    while let line = readLine() {
        DispatchQueue.main.sync {
            let data = (try? JSONEncoder().encode(answer(line))) ?? Data("{}".utf8)
            FileHandle.standardOutput.write(data + Data("\n".utf8))
        }
    }
    exit(0)
}
RunLoop.main.run()
