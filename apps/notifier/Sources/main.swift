import AppKit
import UserNotifications

struct Note: Decodable {
    let id: String
    let title: String
    let subtitle: String?
    let body: String?
    /// Changes what is shown without another sound or banner.
    let isQuiet: Bool?
    let link: String
}

struct NoteChanges: Decodable {
    let post: [Note]
    let remove: [String]
}

struct UnreadCount: Decodable {
    let unread: Int
}

final class Box<Value>: @unchecked Sendable {
    var value: Value
    init(_ value: Value) { self.value = value }
}

let linkKey = "link"

func waitUntilDone(_ work: (@escaping @Sendable () -> Void) -> Void) {
    let semaphore = DispatchSemaphore(value: 0)
    work { _ = semaphore.signal() }
    semaphore.wait()
}

func reply(_ answer: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: answer),
        let text = String(data: data, encoding: .utf8)
    {
        print(text)
    }
}

/// macOS only lets an app notify that it knows, and it is not told of one inside another app.
func openCenter() -> UNUserNotificationCenter {
    LSRegisterURL(Bundle.main.bundleURL as CFURL, false)
    return UNUserNotificationCenter.current()
}

/// Whether the person lets Airdust notify, without ever asking them.
func readAccess(_ center: UNUserNotificationCenter) -> String {
    let access = Box("not_asked")
    waitUntilDone { done in
        center.getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .authorized, .provisional: access.value = "granted"
            case .denied: access.value = "denied"
            default: access.value = "not_asked"
            }
            done()
        }
    }
    return access.value
}

/// Lets macOS ask the person, once. Only runs when they turn notifications on.
func ask(_ center: UNUserNotificationCenter) {
    waitUntilDone { done in
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in done() }
    }
}

func post(_ note: Note, in center: UNUserNotificationCenter) -> String? {
    let content = UNMutableNotificationContent()
    content.title = note.title
    content.subtitle = note.subtitle ?? ""
    content.body = note.body ?? ""
    if note.isQuiet == true {
        content.interruptionLevel = .passive
    } else {
        content.sound = .default
    }
    content.userInfo = [linkKey: note.link]
    let request = UNNotificationRequest(identifier: note.id, content: content, trigger: nil)
    let problem = Box<String?>(nil)
    waitUntilDone { done in
        center.add(request) { error in
            problem.value = error?.localizedDescription
            done()
        }
    }
    return problem.value
}

/// Reading what is left makes sure macOS has taken the others away before this program ends.
func remove(_ ids: [String], from center: UNUserNotificationCenter) {
    if ids.isEmpty { return }
    center.removeDeliveredNotifications(withIdentifiers: ids)
    waitUntilDone { done in
        center.getDeliveredNotifications { _ in done() }
    }
}

func applyChanges() {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard let changes = try? JSONDecoder().decode(NoteChanges.self, from: input) else {
        reply(["ok": false, "error": "invalid_request"])
        return
    }
    let center = openCenter()
    remove(changes.remove, from: center)
    var failedIds: [String] = []
    var problem = ""
    for note in changes.post {
        guard let error = post(note, in: center) else { continue }
        failedIds.append(note.id)
        problem = error
    }
    if failedIds.isEmpty {
        reply(["ok": true])
        return
    }
    let error = readAccess(center) == "granted" ? problem : "not_allowed"
    reply(["ok": false, "error": error, "failedIds": failedIds])
}

/// Tells the Dock tile plug-in, which shows the number while Airdust is closed. It reads the stored
/// one when the Dock starts. This needs no permission to notify.
func showUnread() {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard let count = try? JSONDecoder().decode(UnreadCount.self, from: input) else {
        reply(["ok": false, "error": "invalid_request"])
        return
    }
    UserDefaults.standard.set(count.unread, forKey: "unread")
    UserDefaults.standard.synchronize()
    DistributedNotificationCenter.default().postNotificationName(
        Notification.Name("dev.stoff.airdust.unread"),
        object: String(count.unread),
        userInfo: nil,
        deliverImmediately: true
    )
    reply(["ok": true])
}

/// macOS starts this program when a notification is clicked. It opens Airdust there and ends.
final class ClickHandler: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    private let longestWait: TimeInterval = 10

    func applicationWillFinishLaunching(_ notification: Notification) {
        UNUserNotificationCenter.current().delegate = self
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        DispatchQueue.main.asyncAfter(deadline: .now() + longestWait) { NSApp.terminate(nil) }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        completionHandler()
        guard let link = response.notification.request.content.userInfo[linkKey] as? String,
            let url = URL(string: link)
        else { return }
        NSWorkspace.shared.open(
            [url],
            withApplicationAt: airdustApp(),
            configuration: NSWorkspace.OpenConfiguration()
        ) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    /// The Airdust this program is inside of, at `Contents/Resources/notifier/Airdust.app`.
    private func airdustApp() -> URL {
        var url = Bundle.main.bundleURL
        for _ in 1...4 { url.deleteLastPathComponent() }
        return url
    }
}

switch CommandLine.arguments.dropFirst().first {
case "--status":
    reply(["ok": true, "access": readAccess(openCenter())])
case "--ask":
    let center = openCenter()
    ask(center)
    reply(["ok": true, "access": readAccess(center)])
case "--send":
    applyChanges()
case "--badge":
    showUnread()
default:
    let handler = ClickHandler()
    NSApplication.shared.delegate = handler
    NSApplication.shared.run()
}
