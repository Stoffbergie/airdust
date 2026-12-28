import AppKit

/// The Airdust this program is inside of, at `Contents/Resources/notifier/Airdust.app`.
enum AirdustApp {
    static var url: URL {
        var url = Bundle.main.bundleURL
        for _ in 1...4 { url.deleteLastPathComponent() }
        return url
    }

    static func open(_ link: String) async {
        guard let link = URL(string: link) else { return }
        _ = try? await NSWorkspace.shared.open(
            [link], withApplicationAt: url, configuration: NSWorkspace.OpenConfiguration())
    }

    /// Has Airdust start its background service again, without a window. One that runs hears that its
    /// service has stopped, since opening it would bring up its window.
    static func startInBackground() async {
        let program = url.standardizedFileURL.path
        let isRunning = NSWorkspace.shared.runningApplications.contains {
            $0.bundleURL?.standardizedFileURL.path == program
        }
        if isRunning {
            DistributedNotificationCenter.default().postNotificationName(
                Notification.Name("dev.stoff.airdust.service-stopped"),
                object: nil,
                userInfo: nil,
                deliverImmediately: true
            )
            return
        }
        let quietly = NSWorkspace.OpenConfiguration()
        quietly.activates = false
        quietly.arguments = ["--background"]
        _ = try? await NSWorkspace.shared.openApplication(at: url, configuration: quietly)
    }
}

/// The background service of Airdust on this Mac.
enum Daemon {
    private static let mostTries = 75
    private static let triesBetweenStarts = 10
    private static let secondBetweenTries: UInt64 = 1_000_000_000

    /// Never through a proxy, since the request carries the key to the service.
    private static let session: URLSession = {
        let direct = URLSessionConfiguration.ephemeral
        direct.connectionProxyDictionary = [:]
        return URLSession(configuration: direct)
    }()

    private enum Outcome {
        case done
        case refused(String)
        case unreachable
    }

    private struct Answer: Decodable {
        let ok: Bool
        let error: String?
    }

    /// Asks the service to do something, and waits for it to start when it does not run. Returns what
    /// went wrong, if anything.
    static func call(_ method: String, _ params: [String: String]) async -> String? {
        for attempt in 1...mostTries {
            switch await request(method, params) {
            case .done: return nil
            case .refused(let reason): return reason
            case .unreachable:
                if attempt % triesBetweenStarts == 1 { await AirdustApp.startInBackground() }
                try? await Task.sleep(nanoseconds: secondBetweenTries)
            }
        }
        return "Airdust did not start."
    }

    private static func request(_ method: String, _ params: [String: String]) async -> Outcome {
        let environment = ProcessInfo.processInfo.environment
        let support = FileManager.default.urls(
            for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let folder = environment["AIRDUST_DATA_DIR"].map { URL(fileURLWithPath: $0) }
            ?? support.appendingPathComponent("Airdust")
        let port = environment["AIRDUST_PORT"] ?? "4318"
        guard let url = URL(string: "http://127.0.0.1:\(port)/api/rpc"),
            let token = try? String(contentsOf: folder.appendingPathComponent("ui.token"), encoding: .utf8)
        else { return .unreachable }
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.setValue(
            token.trimmingCharacters(in: .whitespacesAndNewlines),
            forHTTPHeaderField: "x-airdust-ui-token")
        request.httpBody = try? JSONSerialization.data(
            withJSONObject: ["method": method, "params": params])
        guard let (data, response) = try? await session.data(for: request),
            (response as? HTTPURLResponse)?.statusCode != 401,
            let answer = try? JSONDecoder().decode(Answer.self, from: data)
        else { return .unreachable }
        return answer.ok ? .done : .refused(answer.error ?? "Airdust refused it.")
    }
}
