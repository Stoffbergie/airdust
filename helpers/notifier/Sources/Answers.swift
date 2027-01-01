import AppKit
import UserNotifications

/// What a person can do on a notification itself. macOS knows them by the name of their group.
enum NoteActions {
    static let reply = "reply"
    static let markRead = "read"
    static let settle = "settle"
    static let answerCall = "answer"
    static let decline = "decline"

    static func register(in center: UNUserNotificationCenter) {
        let read = UNNotificationAction(identifier: markRead, title: "Mark as Read", options: [])
        let done = UNNotificationAction(identifier: settle, title: "Settle", options: [])
        let answer = UNTextInputNotificationAction(
            identifier: reply,
            title: "Reply",
            options: [.authenticationRequired],
            textInputButtonTitle: "Send",
            textInputPlaceholder: "Message"
        )
        let take = UNNotificationAction(
            identifier: answerCall, title: "Answer", options: [.authenticationRequired])
        let refuse = UNNotificationAction(
            identifier: decline, title: "Decline", options: [.destructive])
        center.setNotificationCategories([
            UNNotificationCategory(
                identifier: "chat", actions: [answer, read, done], intentIdentifiers: []),
            UNNotificationCategory(
                identifier: "inbox", actions: [done, read], intentIdentifiers: []),
            UNNotificationCategory(
                identifier: "call", actions: [take, refuse], intentIdentifiers: []),
        ])
    }
}

/// What was done with a notification, and what it was about.
struct NoteAnswer {
    let action: String
    let id: String
    let targetId: String?
    let title: String
    let link: String
    let answerLink: String?
    let channelId: String?
    let parentId: String?
    let text: String?

    init(_ response: UNNotificationResponse) {
        let request = response.notification.request
        let info = request.content.userInfo
        action = response.actionIdentifier
        id = request.identifier
        targetId = info[NoteKeys.targetId] as? String
        title = request.content.title
        link = info[NoteKeys.link] as? String ?? ""
        answerLink = info[NoteKeys.answerLink] as? String
        channelId = info[NoteKeys.channelId] as? String
        parentId = info[NoteKeys.parentId] as? String
        text = (response as? UNTextInputNotificationResponse)?.userText
    }
}

/// macOS starts this program when something is done with a notification, also when nothing of Airdust
/// runs. It opens Airdust there or passes it on, and ends.
final class AnswerHandler: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    private let longestIdle: TimeInterval = 10
    private var unfinished = 0

    func applicationWillFinishLaunching(_ notification: Notification) {
        UNUserNotificationCenter.current().delegate = self
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        endWhenIdle(after: longestIdle)
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let answer = NoteAnswer(response)
        DispatchQueue.main.async {
            self.unfinished += 1
            Task { @MainActor in
                await self.follow(answer)
                completionHandler()
                self.unfinished -= 1
                self.endWhenIdle(after: 1)
            }
        }
    }

    private func endWhenIdle(after wait: TimeInterval) {
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) {
            if self.unfinished == 0 { NSApp.terminate(nil) }
        }
    }

    @MainActor
    private func follow(_ answer: NoteAnswer) async {
        switch answer.action {
        case UNNotificationDefaultActionIdentifier: await AirdustApp.open(answer.link)
        case NoteActions.answerCall: await AirdustApp.open(answer.answerLink ?? answer.link)
        case NoteActions.decline:
            await change(answer, "notifications.silenceCall", failed: "Not declined")
        case NoteActions.markRead: await change(answer, "inbox.markRead", failed: "Not marked as read")
        case NoteActions.settle: await change(answer, "inbox.settle", failed: "Not settled")
        case NoteActions.reply: await sendReply(answer)
        default: break
        }
    }

    @MainActor
    private func change(_ answer: NoteAnswer, _ method: String, failed: String) async {
        var item = ["id": answer.id]
        item["targetId"] = answer.targetId
        guard let problem = await Daemon.call(method, item) else { return }
        await tellProblem(answer, title: "\(failed): \(answer.title)", problem: problem, text: nil)
    }

    @MainActor
    private func sendReply(_ answer: NoteAnswer) async {
        guard let text = answer.text, !text.isEmpty, let channelId = answer.channelId else { return }
        var reply = [
            "id": answer.id, "channelId": channelId, "text": text, "sendId": UUID().uuidString,
        ]
        reply["targetId"] = answer.targetId
        reply["parentId"] = answer.parentId
        guard let problem = await Daemon.call("notifications.reply", reply) else { return }
        await tellProblem(
            answer, title: "Not sent to \(answer.title)", problem: problem, text: text)
    }

    /// The notification is gone once something was done with it, so this one takes its place. It has
    /// the text of a reply, which is nowhere else.
    private func tellProblem(
        _ answer: NoteAnswer, title: String, problem: String, text: String?
    ) async {
        let note = Note(
            id: "problem:\(UUID().uuidString)",
            targetId: nil,
            title: title,
            subtitle: problem,
            body: text,
            isQuiet: nil,
            link: answer.link,
            actions: nil,
            answerLink: nil,
            channelId: nil,
            parentId: nil
        )
        await Task.detached { _ = post(note, in: UNUserNotificationCenter.current()) }.value
    }
}
