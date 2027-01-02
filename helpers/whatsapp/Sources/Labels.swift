import Foundation

private let maxCompared = 80
/// Words this long are in no label by chance.
private let minSure = 13
/// Before today there is a date too: "30 December at 21:47", or "December 30, 2025 at 9:47 PM". Only
/// the half of the day comes between it and the next comma.
private let timePattern = try! NSRegularExpression(
    pattern: #",(?:[^,\n]*,\s*\d{4})?(?:[^,\n]*\s)?(\d{1,2})[.:](\d{2})([^\d:,]{0,12})(?=,|$)"#,
    options: [.dotMatchesLineSeparators])

/// Signs become looks in WhatsApp, so only letters and digits are compared where there are any.
func toComparable(_ text: String) -> String {
    let letters = text.precomposedStringWithCanonicalMapping.unicodeScalars.filter {
        $0.properties.isAlphabetic || $0.properties.numericType != nil
    }
    return letters.isEmpty ? clean(text) : String(String.UnicodeScalarView(letters))
}

/// A message as WhatsApp's database has it.
struct KnownMessage: Decodable {
    let id: String
    let words: String
    let sentAtMs: Double
    let isAlsoElsewhere: Bool

    var comparable: KnownMessage {
        KnownMessage(
            id: id, words: toComparable(words), sentAtMs: sentAtMs, isAlsoElsewhere: isAlsoElsewhere)
    }
}

/// The words and time a label can stand for. Each time in it can be when the message was sent.
struct Reading {
    let words: String
    let hour: Int
    let minute: Int
    let half: String

    static func all(in label: String) -> [Reading] {
        let text = label as NSString
        let start = text.range(of: ", ").location
        let whole = NSRange(location: 0, length: text.length)
        return timePattern.matches(in: label, range: whole).compactMap { match in
            guard let hour = Int(text.substring(with: match.range(at: 1))),
                let minute = Int(text.substring(with: match.range(at: 2)))
            else { return nil }
            let end = match.range.location
            let hasWords = start != NSNotFound && end >= start + 2
            let words =
                hasWords
                ? text.substring(with: NSRange(location: start + 2, length: end - start - 2)) : ""
            return Reading(
                words: toComparable(words),
                hour: hour, minute: minute,
                half: clean(text.substring(with: match.range(at: 3))).lowercased())
        }
    }

    /// On a clock of 24 hours, or with the half of the day.
    func isSentAt(_ sentAtMs: Double) -> Bool {
        let sentAt = Calendar.current.dateComponents(
            [.hour, .minute], from: Date(timeIntervalSince1970: sentAtMs / 1000))
        guard let sentHour = sentAt.hour, minute == sentAt.minute else { return false }
        if half.isEmpty { return hour == sentHour }
        let letters = half.filter(\.isLetter)
        if letters.hasPrefix("am") && sentHour >= 12 { return false }
        if letters.hasPrefix("pm") && sentHour < 12 { return false }
        return hour % 12 == sentHour % 12
    }

    /// A long text may be cut off in a label, but what is there has to be the same up to its end.
    func hasText(_ text: String) -> Bool {
        guard !text.isEmpty else { return false }
        return words == text || (words.count >= maxCompared && text.hasPrefix(words))
    }
}

/// Whether a label has the time and at least the words of a message, such as below a photo.
func isLike(_ readings: [Reading], _ message: KnownMessage) -> Bool {
    readings.contains {
        $0.isSentAt(message.sentAtMs) && (message.words.isEmpty || $0.words.contains(message.words))
    }
}

/// A place where the messages in sight and those in the database certainly meet.
struct Anchor {
    let bubble: Int
    let message: Int
}

/// Finds which message each label shows, when no other label and no other message fits.
private func pairUp(_ shown: [[Reading]], _ messages: [KnownMessage]) -> [Int?] {
    func isSame(_ readings: [Reading], _ message: KnownMessage) -> Bool {
        readings.contains { $0.isSentAt(message.sentAtMs) && $0.hasText(message.words) }
    }
    return shown.map { readings in
        let alike = messages.indices.filter { isSame(readings, messages[$0]) }
        guard alike.count == 1, let only = alike.first else { return nil }
        return shown.filter { isSame($0, messages[only]) }.count == 1 ? only : nil
    }
}

/// Finds which labels certainly show which message, both with the newest first. That is so for a
/// longer text that nothing else has. A short one can also be the name of something, as in "Photo",
/// so the messages right before and after it have to fit as well.
func findAnchors(_ shown: [[Reading]], _ messages: [KnownMessage]) -> [Anchor] {
    let found = pairUp(shown, messages)
    let anchors = found.indices.compactMap { bubble -> Anchor? in
        guard let message = found[bubble] else { return nil }
        let isLong = messages[message].words.count >= minSure
        let hasNeighbours =
            bubble > 0 && bubble + 1 < found.count
            && found[bubble - 1] == message - 1 && found[bubble + 1] == message + 1
        return isLong || hasNeighbours ? Anchor(bubble: bubble, message: message) : nil
    }
    let isInOrder = zip(anchors, anchors.dropFirst()).allSatisfy { $0.message < $1.message }
    return isInOrder ? anchors : []
}

/// Where a message is among those in sight.
enum Place<Found> {
    case at(Found)
    /// Only newer messages are in sight.
    case further
    case none
}

/// Finds the label of one message. Without a longer text that nothing else has, it is known by its
/// place between two others that are certain, or after the newest end of both, when every label
/// there is like the message in that place.
func findPlace(of wanted: Int, in shown: [[Reading]], _ messages: [KnownMessage]) -> Place<Int> {
    let anchors = findAnchors(shown, messages)
    if let sure = anchors.first(where: { $0.message == wanted }) { return .at(sure.bubble) }
    guard let older = anchors.first(where: { $0.message > wanted }) else { return .further }
    let newestEnd = Anchor(bubble: -1, message: -1)
    let newer = anchors.last { $0.message < wanted } ?? newestEnd
    let isWhole =
        older.bubble - newer.bubble == older.message - newer.message
        && zip(newer.bubble + 1..<older.bubble, newer.message + 1..<older.message)
            .allSatisfy { isLike(shown[$0], messages[$1]) }
    return isWhole ? .at(newer.bubble + wanted - newer.message) : .none
}
