import ApplicationServices
import Foundation

/// Something to do in WhatsApp, one line of JSON each.
struct Task: Decodable {
    enum Kind: String, Decodable { case access, text, open, close }
    let kind: Kind
    let chat: Chat?
    let text: String?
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

private func run(_ task: Task, progress: inout Progress) throws {
    guard AXIsProcessTrusted() else { throw Refusal("whatsapp_no_access") }
    let app = try WhatsApp()
    try app.requireFree()
    if task.kind == .close { return try closeChat(in: app) }
    guard let given = task.chat else { throw Refusal("whatsapp_chat_not_found") }
    let chat = Chat(
        names: given.names, phone: given.phone, isSelf: given.isSelf,
        hasNamesake: given.hasNamesake, longerNames: given.longerNames,
        messages: given.messages.map(\.comparable))
    let opened = try open(chat, in: app)
    guard task.kind == .text, let text = task.text else { return }
    if task.mayBeLeft == true { clearLeft(text, in: app) }
    try send(text, to: opened, in: app, progress: &progress)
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
