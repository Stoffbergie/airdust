import Foundation
#if canImport(EventKit)
import AppKit
import CoreGraphics
import EventKit

struct ExportedCalendar: Encodable {
    let accountId: String
    let calendarId: String
    let calendarTitle: String
    let sourceId: String
    let sourceTitle: String
    let sourceType: String
    let colorHex: String
    let allowsContentModifications: Bool
}

struct ExportedAttendee: Encodable {
    let name: String
    let email: String
    let role: String
    let responseStatus: String
}

struct ExportedEvent: Encodable {
    let accountId: String
    let sourceTitle: String
    let sourceType: String
    let calendarId: String
    let calendarTitle: String
    let colorHex: String
    let providerEventId: String
    let occurrenceKey: String
    let icalUid: String
    let title: String
    let notes: String
    let startMs: Int64
    let endMs: Int64
    let isAllDay: Bool
    let isRecurring: Bool
    let isCancelled: Bool
    /// Whether the owner can be reached during it, as the calendar marks it.
    let isFree: Bool
    let canEdit: Bool
    let organizerName: String
    let organizerEmail: String
    let rsvpStatus: String
    let location: String?
    let url: String?
    let reminderMinutes: Int?
    let alertMs: Int64?
    let repeats: String?
    let changedMs: Int64?
    let attendees: [ExportedAttendee]
}

struct ExportPayload: Encodable {
    let calendars: [ExportedCalendar]
    let events: [ExportedEvent]
}

struct WriteEventRequest: Decodable {
    let providerEventId: String?
    let occurrenceKey: String?
    let occurrenceStartMs: Int64?
    let currentCalendarId: String?
    let calendarId: String?
    let title: String?
    let notes: String?
    let location: String?
    let startMs: Int64?
    let endMs: Int64?
    let isAllDay: Bool?
    let isRecurring: Bool?
    let reminderMinutes: Int?
    let noReminder: Bool?
    let repeats: String?
    let answer: String?
    let isForSeries: Bool?
}

struct WriteEventResponse: Encodable {
    let ok: Bool
    let error: String?
    let providerEventId: String?
    let icalUid: String?
    let calendarId: String?
    let calendarTitle: String?
    let occurrenceKey: String?
}

func mapSourceType(_ sourceType: EKSourceType) -> String {
    switch sourceType {
    case .local: return "local"
    case .exchange: return "exchange"
    case .calDAV: return "caldav"
    case .mobileMe: return "mobileme"
    case .subscribed: return "subscribed"
    case .birthdays: return "birthdays"
    @unknown default: return "unknown"
    }
}

func hexColor(_ cgColor: CGColor?) -> String {
    guard
        let color = cgColor,
        let srgb = CGColorSpace(name: CGColorSpace.sRGB),
        let converted = color.converted(to: srgb, intent: .defaultIntent, options: nil),
        let comps = converted.components,
        comps.count >= 3
    else {
        return "#007aff"
    }
    let r = Int(max(0, min(1, comps[0])) * 255.0)
    let g = Int(max(0, min(1, comps[1])) * 255.0)
    let b = Int(max(0, min(1, comps[2])) * 255.0)
    return String(format: "#%02x%02x%02x", r, g, b)
}

func mapStatus(_ status: EKParticipantStatus) -> String {
    switch status {
    case .accepted: return "accepted"
    case .declined: return "declined"
    case .tentative: return "maybe"
    case .pending: return "pending"
    default: return "pending"
    }
}

final class AccessBox: @unchecked Sendable {
    var granted = false
}

/// Calendars that keep no answer for the reader report `unknown`. Only `pending` waits for one.
func ownAnswer(to event: EKEvent) -> String {
    let isOrganizer = event.organizer?.isCurrentUser ?? false
    let me = (event.attendees ?? []).first(where: { $0.isCurrentUser })
    guard let me, !isOrganizer, me.participantStatus != .unknown else { return "accepted" }
    return mapStatus(me.participantStatus)
}

func role(of participant: EKParticipant) -> String {
    if participant.isCurrentUser { return "You" }
    switch participant.participantType {
    case .room, .resource: return "Room"
    default: return "Attendee"
    }
}

/// Whether an alarm goes off a while before or after the start. One at a fixed date or at a place is
/// left alone.
func isBeforeStart(_ alarm: EKAlarm) -> Bool {
    alarm.absoluteDate == nil && alarm.structuredLocation == nil && alarm.proximity == .none
}

/// The reminder Airdust shows and changes: the first one of the event that has to do with its start.
func shownAlarm(of event: EKEvent) -> EKAlarm? {
    (event.alarms ?? []).first(where: isBeforeStart)
}

func reminderMinutes(of event: EKEvent) -> Int? {
    shownAlarm(of: event).map { Int(-$0.relativeOffset / 60) }
}

/// When macOS last announces an event before it starts, also at a fixed time. An alert at a place has
/// no time.
func lastAlertMs(of event: EKEvent) -> Int64? {
    let times = (event.alarms ?? []).compactMap { alarm -> Date? in
        if let date = alarm.absoluteDate { return date }
        return isBeforeStart(alarm) ? event.startDate.addingTimeInterval(alarm.relativeOffset) : nil
    }
    let last = times.filter { $0 <= event.startDate }.max()
    return last.map { Int64($0.timeIntervalSince1970 * 1000) }
}

/// Whether a rule says more than "every week", "every month" or "every year" can tell, such as Monday
/// to Friday, the second Tuesday, or the 1st and the 15th.
func needsMoreWords(_ rule: EKRecurrenceRule) -> Bool {
    let weekdays = rule.daysOfTheWeek?.count ?? 0
    let monthDays = rule.daysOfTheMonth?.count ?? 0
    let months = rule.monthsOfTheYear?.count ?? 0
    let positions = rule.setPositions?.count ?? 0
    return weekdays > (rule.frequency == .weekly ? 1 : 0)
        || monthDays > 1
        || months > (rule.frequency == .yearly ? 1 : 0)
        || positions > 0
}

func describeRepeat(of event: EKEvent) -> String? {
    guard event.hasRecurrenceRules, let rules = event.recurrenceRules, let rule = rules.first
    else { return nil }
    if rules.count > 1 || needsMoreWords(rule) { return "other" }
    switch (rule.frequency, rule.interval) {
    case (.daily, 1): return "daily"
    case (.weekly, 1): return "weekly"
    case (.weekly, 2): return "biweekly"
    case (.monthly, 1): return "monthly"
    case (.yearly, 1): return "yearly"
    default: return "other"
    }
}

func recurrenceRule(for repeats: String?) -> EKRecurrenceRule? {
    switch repeats {
    case "weekly": return EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, end: nil)
    case "biweekly": return EKRecurrenceRule(recurrenceWith: .weekly, interval: 2, end: nil)
    case "monthly": return EKRecurrenceRule(recurrenceWith: .monthly, interval: 1, end: nil)
    default: return nil
    }
}

/// Says why the calendar cannot be read, without ever asking macOS for access.
func calendarAccessProblem() -> String? {
    switch EKEventStore.authorizationStatus(for: .event) {
    case .fullAccess: return nil
    case .notDetermined: return "calendar_access_not_asked"
    default: return "calendar_permission_denied"
    }
}

/// Lets macOS ask the person for access when it has not yet. Only runs for something they chose to do.
func requestEventStore() -> EKEventStore? {
    let store = EKEventStore()
    let semaphore = DispatchSemaphore(value: 0)
    let box = AccessBox()
    store.requestFullAccessToEvents { ok, _ in
        box.granted = ok
        semaphore.signal()
    }
    semaphore.wait()
    return box.granted ? store : nil
}

func printJson<T: Encodable>(_ value: T) {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    if let data = try? encoder.encode(value), let text = String(data: data, encoding: .utf8) {
        print(text)
    }
}

let occurrenceKeyPrefix = "orig:"

func occurrenceKey(of event: EKEvent) -> String {
    let date: Date = event.occurrenceDate ?? event.startDate ?? Date()
    return "\(occurrenceKeyPrefix)\(Int64(date.timeIntervalSince1970 * 1000))"
}

/// Finds the exact occurrence that was asked for. Looking a repeating event up by its identifier
/// alone returns the first one of the series, and two calendars can hold it under one identifier.
func findEvent(store: EKEventStore, req: WriteEventRequest) -> EKEvent? {
    guard let id = req.providerEventId, !id.isEmpty else { return nil }
    guard let calendarId = req.currentCalendarId else { return nil }
    if let key = req.occurrenceKey {
        let originalStartMs = Int64(key.dropFirst(occurrenceKeyPrefix.count))
        for startMs in [req.occurrenceStartMs, originalStartMs].compactMap({ $0 }) {
            let day = Date(timeIntervalSince1970: Double(startMs) / 1000.0)
            let predicate = store.predicateForEvents(
                withStart: day.addingTimeInterval(-86400),
                end: day.addingTimeInterval(86400),
                calendars: nil
            )
            let match = store.events(matching: predicate).first { event in
                event.eventIdentifier == id && occurrenceKey(of: event) == key
                    && event.calendar?.calendarIdentifier == calendarId
            }
            if let match { return match }
        }
    }
    guard req.isRecurring != true else { return nil }
    guard let event = store.event(withIdentifier: id), !event.hasRecurrenceRules else { return nil }
    return event.calendar?.calendarIdentifier == calendarId ? event : nil
}

func runSnapshot(from start: Date, to end: Date) {
    if let problem = calendarAccessProblem() {
        print("{\"error\":\"\(problem)\"}")
        return
    }
    let store = EKEventStore()

    let exportedCalendars: [ExportedCalendar] = store.calendars(for: .event).map { cal in
        ExportedCalendar(
            accountId: "calendar:\(cal.calendarIdentifier)",
            calendarId: cal.calendarIdentifier,
            calendarTitle: cal.title,
            sourceId: cal.source.sourceIdentifier,
            sourceTitle: cal.source.title,
            sourceType: mapSourceType(cal.source.sourceType),
            colorHex: hexColor(cal.cgColor),
            allowsContentModifications: cal.allowsContentModifications
        )
    }

    var cursor = start
    var exported: [ExportedEvent] = []
    let maxChunkSeconds: TimeInterval = 365 * 3 * 86400

    while cursor < end {
        let chunkEnd = min(end, cursor.addingTimeInterval(maxChunkSeconds))
        let predicate = store.predicateForEvents(withStart: cursor, end: chunkEnd, calendars: nil)
        for ev in store.events(matching: predicate) {
            guard let startDate = ev.startDate, let endDate = ev.endDate else { continue }
            let startMs = Int64(startDate.timeIntervalSince1970 * 1000)
            let endMs = Int64(endDate.timeIntervalSince1970 * 1000)
            let attendees = (ev.attendees ?? []).map { att in
                let rawUrl = att.url.absoluteString.replacingOccurrences(of: "mailto:", with: "")
                return ExportedAttendee(
                    name: att.name ?? rawUrl,
                    email: rawUrl,
                    role: role(of: att),
                    responseStatus: mapStatus(att.participantStatus)
                )
            }
            let orgEmail = ev.organizer?.url.absoluteString.replacingOccurrences(of: "mailto:", with: "") ?? ""
            exported.append(ExportedEvent(
                accountId: "calendar:\(ev.calendar.calendarIdentifier)",
                sourceTitle: ev.calendar.source.title,
                sourceType: mapSourceType(ev.calendar.source.sourceType),
                calendarId: ev.calendar.calendarIdentifier,
                calendarTitle: ev.calendar.title,
                colorHex: hexColor(ev.calendar.cgColor),
                providerEventId: ev.eventIdentifier ?? ev.calendarItemIdentifier,
                occurrenceKey: occurrenceKey(of: ev),
                icalUid: ev.calendarItemExternalIdentifier ?? ev.eventIdentifier ?? ev.calendarItemIdentifier,
                title: ev.title ?? "Untitled",
                notes: ev.notes ?? "",
                startMs: startMs,
                endMs: endMs,
                isAllDay: ev.isAllDay,
                isRecurring: ev.hasRecurrenceRules || ev.isDetached,
                isCancelled: ev.status == .canceled,
                isFree: ev.availability == .free,
                canEdit: ev.calendar.allowsContentModifications && (ev.organizer?.isCurrentUser ?? true),
                organizerName: ev.organizer?.name ?? orgEmail,
                organizerEmail: orgEmail,
                rsvpStatus: ownAnswer(to: ev),
                location: ev.location,
                url: ev.url?.absoluteString,
                reminderMinutes: reminderMinutes(of: ev),
                alertMs: lastAlertMs(of: ev),
                repeats: describeRepeat(of: ev),
                changedMs: ev.lastModifiedDate.map { Int64($0.timeIntervalSince1970 * 1000) },
                attendees: attendees
            ))
        }
        cursor = chunkEnd
    }

    printJson(ExportPayload(calendars: exportedCalendars, events: exported))
}

func resolveWritableCalendar(store: EKEventStore, calendarId: String?) -> EKCalendar? {
    guard let id = calendarId, let cal = store.calendar(withIdentifier: id) else { return nil }
    return cal.allowsContentModifications ? cal : nil
}

/// Changes the reminder that is shown and leaves every other alarm of the event as it is.
func applyReminder(event: EKEvent, req: WriteEventRequest) {
    var alarms = event.alarms ?? []
    if req.noReminder == true {
        alarms.removeAll(where: isBeforeStart)
        event.alarms = alarms.isEmpty ? nil : alarms
        return
    }
    guard let minutes = req.reminderMinutes else { return }
    let alarm = EKAlarm(relativeOffset: TimeInterval(-minutes * 60))
    if let shown = alarms.firstIndex(where: isBeforeStart) {
        alarms[shown] = alarm
    } else {
        alarms.append(alarm)
    }
    event.alarms = alarms
}

/// Makes a single event repeat. An event that already repeats keeps its own rule. Returns how far
/// saving has to reach.
func applyRepeat(event: EKEvent, req: WriteEventRequest) -> EKSpan {
    guard !event.hasRecurrenceRules, !event.isDetached, let rule = recurrenceRule(for: req.repeats)
    else { return .thisEvent }
    event.addRecurrenceRule(rule)
    return .futureEvents
}

func applyFields(event: EKEvent, req: WriteEventRequest) {
    if let title = req.title { event.title = title }
    if let notes = req.notes { event.notes = notes }
    if let location = req.location { event.location = location }
    if let isAllDay = req.isAllDay { event.isAllDay = isAllDay }
    if let startMs = req.startMs {
        event.startDate = Date(timeIntervalSince1970: Double(startMs) / 1000.0)
    }
    if let endMs = req.endMs {
        event.endDate = Date(timeIntervalSince1970: Double(endMs) / 1000.0)
    }
    applyReminder(event: event, req: req)
}

/// Shows an event in Calendar.app, on its own day when it repeats.
func openInCalendar(_ event: EKEvent) -> Bool {
    var path = event.calendarItemIdentifier
    if event.hasRecurrenceRules || event.isDetached {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: "UTC")
        format.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        path = "\(format.string(from: event.occurrenceDate ?? event.startDate))/\(path)"
    }
    guard let url = URL(string: "ical://ekevent/\(path)?method=show&options=more") else { return false }
    return NSWorkspace.shared.open(url)
}

private let answerStatuses: [String: EKParticipantStatus] = [
    "accepted": .accepted,
    "maybe": .tentative,
    "declined": .declined,
]

/// Answers an invite in its calendar, which tells the organiser. macOS has this for its own Calendar
/// and describes it nowhere, so it is only used where the event has it and allows it.
func answerInvite(store: EKEventStore, found: EKEvent, req: WriteEventRequest) {
    guard let status = answerStatuses[req.answer ?? ""] else {
        writeFailure("invalid_request_json")
        return
    }
    let isForSeries = req.isForSeries == true
    let first = isForSeries ? store.event(withIdentifier: found.eventIdentifier) : found
    guard let event = first, event.calendar.calendarIdentifier == found.calendar.calendarIdentifier else {
        writeFailure("event_not_found")
        return
    }
    let needed = ["setParticipationStatus:", "allowsParticipationStatusModifications"]
    guard needed.allSatisfy({ event.responds(to: NSSelectorFromString($0)) }),
          event.value(forKey: "allowsParticipationStatusModifications") as? Bool == true
    else {
        writeFailure("calendar_not_answerable")
        return
    }
    event.setValue(status.rawValue, forKey: "participationStatus")
    do {
        try store.save(event, span: isForSeries ? .futureEvents : .thisEvent, commit: true)
        printJson(WriteEventResponse(
            ok: true,
            error: nil,
            providerEventId: event.eventIdentifier,
            icalUid: nil,
            calendarId: event.calendar.calendarIdentifier,
            calendarTitle: event.calendar.title,
            occurrenceKey: nil
        ))
    } catch {
        writeFailure("eventkit_save_failed")
    }
}

func writeFailure(_ code: String) {
    printJson(WriteEventResponse(
        ok: false,
        error: code,
        providerEventId: nil,
        icalUid: nil,
        calendarId: nil,
        calendarTitle: nil,
        occurrenceKey: nil
    ))
}

func runEventCommand(mode: String) {
    if let problem = calendarAccessProblem() {
        writeFailure(problem)
        return
    }
    let store = EKEventStore()
    let stdinData = FileHandle.standardInput.readDataToEndOfFile()
    guard let req = try? JSONDecoder().decode(WriteEventRequest.self, from: stdinData) else {
        writeFailure("invalid_request_json")
        return
    }
    if mode == "--create" {
        guard let cal = resolveWritableCalendar(store: store, calendarId: req.calendarId) else {
            writeFailure("calendar_not_writable")
            return
        }
        let ev = EKEvent(eventStore: store)
        ev.calendar = cal
        applyFields(event: ev, req: req)
        let span = applyRepeat(event: ev, req: req)
        do {
            try store.save(ev, span: span, commit: true)
            printJson(WriteEventResponse(
                ok: true,
                error: nil,
                providerEventId: ev.eventIdentifier,
                icalUid: ev.calendarItemExternalIdentifier ?? ev.eventIdentifier,
                calendarId: cal.calendarIdentifier,
                calendarTitle: cal.title,
                occurrenceKey: occurrenceKey(of: ev)
            ))
        } catch {
            writeFailure("eventkit_save_failed")
        }
        return
    }
    guard let ev = findEvent(store: store, req: req) else {
        writeFailure("event_not_found")
        return
    }
    if mode == "--open" {
        guard openInCalendar(ev) else {
            writeFailure("calendar_open_failed")
            return
        }
        printJson(WriteEventResponse(
            ok: true,
            error: nil,
            providerEventId: req.providerEventId,
            icalUid: nil,
            calendarId: nil,
            calendarTitle: nil,
            occurrenceKey: req.occurrenceKey
        ))
        return
    }
    if mode == "--answer" {
        answerInvite(store: store, found: ev, req: req)
        return
    }
    guard ev.calendar.allowsContentModifications else {
        writeFailure("calendar_not_writable")
        return
    }
    if mode == "--delete" {
        let deletedCalId = ev.calendar.calendarIdentifier
        let deletedCalTitle = ev.calendar.title
        do {
            try store.remove(ev, span: .thisEvent, commit: true)
            printJson(WriteEventResponse(
                ok: true,
                error: nil,
                providerEventId: req.providerEventId,
                icalUid: nil,
                calendarId: deletedCalId,
                calendarTitle: deletedCalTitle,
                occurrenceKey: nil
            ))
        } catch {
            writeFailure("eventkit_delete_failed")
        }
        return
    }
    applyFields(event: ev, req: req)
    let span = applyRepeat(event: ev, req: req)
    do {
        try store.save(ev, span: span, commit: true)
        printJson(WriteEventResponse(
            ok: true,
            error: nil,
            providerEventId: ev.eventIdentifier,
            icalUid: ev.calendarItemExternalIdentifier ?? ev.eventIdentifier,
            calendarId: ev.calendar.calendarIdentifier,
            calendarTitle: ev.calendar.title,
            occurrenceKey: occurrenceKey(of: ev)
        ))
    } catch {
        writeFailure("eventkit_save_failed")
    }
}

/// Lets macOS ask the person for access, after they chose to allow it.
func askForCalendarAccess() {
    _ = requestEventStore()
    print("{\"ok\":\(calendarAccessProblem() == nil)}")
}

func dateArgument(_ name: String, defaultDaysFromNow: Double) -> Date {
    let args = CommandLine.arguments
    if let index = args.firstIndex(of: name), index + 1 < args.count, let ms = Double(args[index + 1]) {
        return Date(timeIntervalSince1970: ms / 1000)
    }
    return Date(timeIntervalSinceNow: defaultDaysFromNow * 86400)
}

let args = CommandLine.arguments
if args.count >= 2 && ["--create", "--update", "--delete", "--open", "--answer"].contains(args[1]) {
    runEventCommand(mode: args[1])
} else if args.count >= 2 && ["--reminder-create", "--reminder-update", "--reminder-delete"].contains(args[1]) {
    runReminderCommand(mode: args[1])
} else if args.count >= 2 && args[1] == "--ask" {
    askForCalendarAccess()
} else if args.count >= 2 && args[1] == "--reminder-access" {
    reportReminderAccess()
} else if args.count >= 2 && args[1] == "--reminder-ask" {
    askForReminderAccess()
} else if args.count >= 2 && args[1] == "--places" {
    runPlacesCommand()
} else if args.count >= 2 && args[1] == "--place-map" {
    runPlaceMapCommand()
} else {
    runSnapshot(
        from: dateArgument("--from", defaultDaysFromNow: -30),
        to: dateArgument("--to", defaultDaysFromNow: 90)
    )
}
#else
print("{\"calendars\":[],\"events\":[]}")
#endif
