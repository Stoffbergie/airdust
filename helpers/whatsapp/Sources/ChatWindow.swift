import ApplicationServices
import Foundation

/// What WhatsApp calls the parts of its window.
private enum PartId {
    static let list = "ChatListView_TableView"
    static let header = "NavigationBar_HeaderViewButton"
    static let messages = "ChatMessagesTableView"
    static let bubble = "WAMessageBubbleTableViewCell"
    static let composer = "ChatBar_ComposerTextView"
    static let send = "ChatBar_SendButton"
    static let cancel = "ChatBar_CancelButton"
    static let closeQuote = "ReplyContextView_DismissButton"
    static let searchBox = "TokenizedSearchBar_TextView"
    static let closeSearch = "TokenizedSearchBar_DeleteButton"
    static let foundChat = "ChatListSearchView_ChatResult"
    static let reaction = "ReactionsTray_ReactionButton"
    static let closeEditor = "MultiSend_BackButton"
    static let editedFile = "MultiSend_MediaBrowserItem"
    static let recipient = "WAMultiSendBottomBarView_AudienceSelector"
}
private let maxLookedAt = 4000
private let telling = 3
private let quickReactions = 6

/// What tells a conversation apart from all others in WhatsApp's window.
struct Chat: Decodable {
    let names: [String]
    let phone: String
    /// What WhatsApp's search can find it by, the surest first.
    let searches: [String]
    let isSelf: Bool
    let hasNamesake: Bool
    let longerNames: [String]
    /// Newest first.
    let messages: [KnownMessage]
}

/// Whether WhatsApp shows someone by this number, which it reads out in groups of digits.
func isNumber(_ shown: String, _ phone: String) -> Bool {
    !phone.isEmpty && shown.allSatisfy { $0.isNumber || " +,()-.".contains($0) }
        && shown.filter(\.isNumber) == phone
}

/// The box a message is written in, with what stands around it.
struct Composer {
    let box: Element
    let hasSendButton: Bool
    /// What stands above the box of the message it answers: who wrote it and its words. WhatsApp
    /// 27.1 has no name for it, so its place tells.
    let quote: String?

    var text: String { box.text(kAXValueAttribute) }
}

/// WhatsApp's window with its list of conversations, or with the editor for files that takes the
/// place of that, as it was at one moment.
struct ChatWindow {
    let window: Element
    let parts: [Part]

    init?(of app: WhatsApp) {
        for window in app.root.elements(kAXWindowsAttribute) {
            let parts = ChatWindow.look(through: window)
            if parts.contains(where: { [PartId.list, PartId.closeEditor].contains($0.id) }) {
                self.window = window
                self.parts = parts
                return
            }
        }
        return nil
    }

    private init(window: Element) {
        self.window = window
        parts = ChatWindow.look(through: window)
    }

    /// The same window as it is now.
    func again() -> ChatWindow { ChatWindow(window: window) }

    /// Goes through everything in a window, but not into its two long lists.
    private static func look(through window: Element) -> [Part] {
        var parts: [Part] = []
        var waiting = [window]
        var index = 0
        while index < waiting.count && index < maxLookedAt {
            let part = Part(waiting[index])
            parts.append(part)
            if part.id != PartId.list && part.id != PartId.messages { waiting += part.children }
            index += 1
        }
        return parts
    }

    private func first(_ id: String) -> Part? { parts.first { $0.id == id } }

    /// The name above the open conversation, or nothing when none is open.
    var title: String { first(PartId.header)?.label ?? "" }
    var header: Element? { first(PartId.header)?.element }
    var searchBox: Element? { first(PartId.searchBox)?.element }
    var isSearching: Bool { first(PartId.closeSearch) != nil }
    /// Whether WhatsApp shows a file or picture that is about to be sent.
    var hasEditor: Bool { closeEditorButton != nil }
    var closeEditorButton: Element? { first(PartId.closeEditor)?.element }
    /// Whether there is more than one file in that editor, which lists them only then.
    var hasSeveralFiles: Bool { first(PartId.editedFile) != nil }
    /// Who the editor sends to.
    var recipients: [String] {
        parts.filter { $0.id.hasPrefix(PartId.recipient) && $0.role == kAXButtonRole }.map(\.label)
    }
    /// Whether the box has a message in it that was sent before, to change it.
    var isChanging: Bool { first(PartId.cancel) != nil }
    /// What WhatsApp offers to react with: six quick ones, then those the person used before.
    var reactions: [Part] { parts.filter { $0.id == PartId.reaction } }
    var offersReactions: Bool { reactions.count >= quickReactions }
    var foundChats: [Part] { parts.filter { $0.id == PartId.foundChat } }

    var composer: Composer? {
        guard let box = first(PartId.composer) else { return nil }
        let row = (box.element.element(kAXParentAttribute)?.elements(kAXChildrenAttribute) ?? [])
            .map(Part.init)
        let quoted = row.indices.dropLast().first { index in
            row[index].role == "AXGenericElement" && row[index + 1].role == kAXButtonRole
                && row[index + 1].id.isEmpty
        }
        return Composer(
            box: box.element, hasSendButton: first(PartId.send) != nil,
            quote: quoted.map { row[$0].label } ?? first(PartId.closeQuote).map { _ in "" })
    }

    /// The messages in sight, the newest first.
    private func listBubbles() -> [Part] {
        (first(PartId.messages)?.children ?? []).reversed().map(Part.init)
            .filter { $0.id == PartId.bubble }
    }

    /// What the messages in sight can stand for, the newest first.
    private func readBubbles() -> [[Reading]] { listBubbles().map { Reading.all(in: $0.label) } }

    /// Looks for the one bubble that certainly shows a message.
    func find(_ message: KnownMessage, among messages: [KnownMessage]) -> Place<Element> {
        guard let wanted = messages.firstIndex(where: { $0.id == message.id }) else { return .none }
        let bubbles = listBubbles()
        switch findPlace(of: wanted, in: bubbles.map { Reading.all(in: $0.label) }, messages) {
        case .at(let place): return .at(bubbles[place].element)
        case .further: return .further
        case .none: return .none
        }
    }

    /// Tells whether WhatsApp could still scroll.
    func scrollToOlder() -> Bool {
        first(PartId.messages)?.element.act("AXScrollUpByPage") ?? false
    }

    /// Where messages are in full sight: below the name of the conversation and above the box.
    var openArea: CGRect? {
        guard let list = first(PartId.messages)?.element.frame, let header = header?.frame,
            let box = composer?.box.frame, header.maxY < box.minY
        else { return nil }
        return CGRect(
            x: list.minX, y: header.maxY, width: list.width, height: box.minY - header.maxY)
    }

    /// Whether the last message in sight is this one.
    func endsWith(_ message: KnownMessage) -> Bool {
        guard let shown = readBubbles().first else { return false }
        return isLike(shown, message)
            || shown.contains { $0.isSentAt(message.sentAtMs) && $0.hasText(message.words) }
    }

    /// Whether the open conversation is the one that is meant: by its name or number, and by the
    /// messages in it. Where somebody else has the same name, messages that are not in the other
    /// conversation have to tell them apart. One found by its number has the name it was found
    /// under. The person's own conversation can have any name before "(You)", so its messages tell.
    func isShowing(_ chat: Chat, foundAs foundLabel: String? = nil) -> Bool {
        guard !title.isEmpty else { return false }
        let names = chat.names.map(clean)
        let isExact = isNumber(title, chat.phone)
        let isNamed =
            isExact || names.contains(title)
            || (chat.isSelf && title.hasPrefix(names.first ?? title))
        let isLikeOwn = chat.isSelf && title.hasSuffix(")") && title.contains("(")
        guard isNamed || isLikeOwn || foundLabel == title else { return false }
        let hasOwnTitle = names.contains(title) || isLikeOwn
        let isOnlyOne = isExact || (hasOwnTitle && !chat.hasNamesake)
        if chat.messages.allSatisfy({ $0.words.isEmpty }) { return isOnlyOne }
        let shown = readBubbles()
        /// An album from somebody else has no time in its label, so it tells nothing.
        let dated = shown.filter { !$0.isEmpty }
        if !shown.isEmpty && dated.isEmpty { return isOnlyOne }
        let known = dated.map { readings in chat.messages.contains { isLike(readings, $0) } }
        let certain = findAnchors(shown, chat.messages).filter {
            !chat.messages[$0.message].isAlsoElsewhere
        }
        let isTold =
            isNamed
            ? isExact || !chat.hasNamesake || certain.count >= telling
            : !certain.isEmpty || (foundLabel == title && !known.contains(false))
        let knownCount = known.filter { $0 }.count
        return isTold && !dated.isEmpty && knownCount * 2 >= min(dated.count, chat.messages.count)
    }

    /// The conversations a search came up with that can be the one that is meant. Someone who is not
    /// saved stands there by their number, which nobody else has. WhatsApp can also have a name of
    /// its own for someone, so the only one it found by their number counts too.
    func matches(for chat: Chat, foundBy words: String) -> [Part] {
        let exact = foundChats.filter { row in
            let name = row.label.range(of: ", ").map { row.label[..<$0.lowerBound] }
            return isNumber(name.map(String.init) ?? row.label, chat.phone)
        }
        if !exact.isEmpty { return exact }
        let name = clean(chat.names.first ?? "")
        let ends = chat.isSelf ? [",", " ("] : [","]
        let longerNames = chat.longerNames.map(clean)
        let named = foundChats.filter { row in
            if row.label == name { return true }
            let isOther = longerNames.contains { row.label.hasPrefix($0) }
            return ends.contains { row.label.hasPrefix(name + $0) } && !isOther
        }
        return named.isEmpty && words == chat.phone ? foundChats : named
    }
}
