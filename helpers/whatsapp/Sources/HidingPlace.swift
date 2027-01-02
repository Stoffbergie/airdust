import AppKit
import ApplicationServices

/// The smallest WhatsApp makes its window.
private let smallest = CGSize(width: 800, height: 600)
/// Stays clear of round corners, and of a title bar that lets shapes through.
private let margin = 40.0

/// A window on the screen, as macOS lists it.
struct ShownWindow {
    let number: Int
    let processId: pid_t
    let frame: CGRect
    let isSolid: Bool

    init?(_ facts: [String: Any]) {
        guard facts[kCGWindowLayer as String] as? Int == 0,
            let number = facts[kCGWindowNumber as String] as? Int,
            let processId = facts[kCGWindowOwnerPID as String] as? pid_t,
            let bounds = facts[kCGWindowBounds as String] as? NSDictionary,
            let frame = CGRect(dictionaryRepresentation: bounds)
        else { return nil }
        self.number = number
        self.processId = processId
        self.frame = frame
        isSolid = facts[kCGWindowAlpha as String] as? Double == 1
    }

    /// The windows on the screen, the one in front first.
    static func all() -> [ShownWindow] {
        let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        let facts = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] ?? []
        return facts.compactMap(ShownWindow.init)
    }
}

/// Where WhatsApp's window is while it is awake. MacOS puts it right behind the app the person is
/// in, so under the window of that app nothing of it shows.
enum HidingPlace {
    /// Finds the middle of the front window, or nothing when that is too small to hide WhatsApp.
    static func find(for app: WhatsApp) -> CGRect? {
        let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
        let cover = ShownWindow.all().first {
            $0.processId == front && $0.processId != app.process.processIdentifier && $0.isSolid
                && $0.frame.width >= smallest.width + 2 * margin
                && $0.frame.height >= smallest.height + 2 * margin
        }
        guard let cover else { return nil }
        let origin = CGPoint(
            x: cover.frame.midX - smallest.width / 2, y: cover.frame.midY - smallest.height / 2)
        return CGRect(origin: origin, size: smallest)
    }

    /// Whether another window still hides all of WhatsApp's.
    static func isCovering(_ app: WhatsApp) -> Bool {
        let shown = ShownWindow.all()
        guard let place = shown.firstIndex(where: { $0.processId == app.process.processIdentifier })
        else { return true }
        return shown[..<place].contains { $0.isSolid && $0.frame.contains(shown[place].frame) }
    }
}

/// A window's place and size, to give back what the person left.
struct Frame {
    private let position: CFTypeRef?
    private let size: CFTypeRef?

    init(of window: Element) {
        position = window.value(kAXPositionAttribute)
        size = window.value(kAXSizeAttribute)
    }

    init(_ frame: CGRect) {
        var (origin, extent) = (frame.origin, frame.size)
        position = AXValueCreate(.cgPoint, &origin)
        size = AXValueCreate(.cgSize, &extent)
    }

    func give(to window: Element) {
        if let size { window.set(kAXSizeAttribute, size) }
        if let position { window.set(kAXPositionAttribute, position) }
    }

    func isSame(as other: Frame) -> Bool {
        func isEqual(_ one: CFTypeRef?, _ two: CFTypeRef?) -> Bool {
            guard let one, let two else { return one == nil && two == nil }
            return CFEqual(one, two)
        }
        return isEqual(position, other.position) && isEqual(size, other.size)
    }
}
