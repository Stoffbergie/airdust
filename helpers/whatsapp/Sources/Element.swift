import ApplicationServices
import Foundation

/// Signs that only turn the direction of a text, and differ between a window and a database.
private func isUnseen(_ sign: Unicode.Scalar) -> Bool {
    switch sign.value {
    case 0x200E, 0x200F, 0x202A...0x202E, 0x2066...0x2069: true
    default: false
    }
}

func clean(_ text: String) -> String {
    let scalars = text.precomposedStringWithCanonicalMapping.unicodeScalars.filter {
        !isUnseen($0)
    }
    return String(String.UnicodeScalarView(scalars))
        .split(whereSeparator: \.isWhitespace).joined(separator: " ")
}

/// Something in WhatsApp's window, as Accessibility names it.
struct Element {
    let reference: AXUIElement

    func value(_ attribute: String) -> CFTypeRef? {
        var found: CFTypeRef?
        let error = AXUIElementCopyAttributeValue(reference, attribute as CFString, &found)
        return error == .success ? found : nil
    }

    func text(_ attribute: String) -> String {
        Element.text(of: value(attribute))
    }

    /// The text in a box, or nothing when it could not be read. An empty box has no value.
    func readWritten() -> String? {
        var found: CFTypeRef?
        let error = AXUIElementCopyAttributeValue(
            reference, kAXValueAttribute as CFString, &found)
        if error == .noValue { return "" }
        return error == .success ? Element.text(of: found) : nil
    }

    func isOn(_ attribute: String) -> Bool {
        (value(attribute) as? Bool) ?? false
    }

    func element(_ attribute: String) -> Element? {
        guard let found = value(attribute), CFGetTypeID(found) == AXUIElementGetTypeID() else {
            return nil
        }
        return Element(reference: found as! AXUIElement)
    }

    func elements(_ attribute: String) -> [Element] {
        (value(attribute) as? [AXUIElement] ?? []).map(Element.init)
    }

    @discardableResult
    func set(_ attribute: String, _ value: CFTypeRef) -> Bool {
        AXUIElementSetAttributeValue(reference, attribute as CFString, value) == .success
    }

    @discardableResult
    func act(_ action: String) -> Bool {
        AXUIElementPerformAction(reference, action as CFString) == .success
    }

    var label: String {
        let description = clean(text(kAXDescriptionAttribute))
        return description.isEmpty ? clean(text(kAXTitleAttribute)) : description
    }

    /// Where it is on the screen, or nothing when it has no place there.
    var frame: CGRect? {
        guard let position = value(kAXPositionAttribute), let size = value(kAXSizeAttribute) else {
            return nil
        }
        var frame = CGRect.zero
        let hasPlace =
            AXValueGetValue(position as! AXValue, .cgPoint, &frame.origin)
            && AXValueGetValue(size as! AXValue, .cgSize, &frame.size)
        return hasPlace ? frame : nil
    }

    static func text(of value: Any?) -> String {
        if let words = value as? String { return words }
        return (value as? NSAttributedString)?.string ?? ""
    }
}

/// What one look at an element told, so that WhatsApp is asked once and not for each part.
struct Part {
    let element: Element
    let id: String
    let role: String
    let label: String
    let children: [Element]

    private static let attributes = [
        kAXIdentifierAttribute, kAXRoleAttribute, kAXDescriptionAttribute, kAXTitleAttribute,
        kAXChildrenAttribute,
    ]

    init(_ element: Element) {
        var found: CFArray?
        AXUIElementCopyMultipleAttributeValues(
            element.reference, Part.attributes as CFArray, [], &found)
        let values = found as? [Any] ?? []
        let texts = values.prefix(4).map { clean(Element.text(of: $0)) }
        let isComplete = values.count == Part.attributes.count
        self.element = element
        id = isComplete ? texts[0] : ""
        role = isComplete ? texts[1] : ""
        label = isComplete ? (texts[2].isEmpty ? texts[3] : texts[2]) : ""
        children = isComplete ? (values[4] as? [AXUIElement] ?? []).map(Element.init) : []
    }
}
