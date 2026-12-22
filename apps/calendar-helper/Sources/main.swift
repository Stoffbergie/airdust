import Foundation
#if canImport(EventKit)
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
    let organizerName: String
    let organizerEmail: String
    let rsvpStatus: String
    let location: String?
    let url: String?
    let attendees: [ExportedAttendee]
}

struct ExportPayload: Encodable {
    let calendars: [ExportedCalendar]
    let events: [ExportedEvent]
}

struct WriteEventRequest: Decodable {
    let providerEventId: String?
    let calendarId: String?
    let title: String?
    let notes: String?
    let location: String?
    let startMs: Int64?
    let endMs: Int64?
    let isAllDay: Bool?
    let reminderMinutes: Int?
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

func runSnapshot(from start: Date, to end: Date) {
    guard let store = requestEventStore() else {
        print("{\"error\":\"calendar_permission_denied\"}")
        return
    }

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
            let occDate: Date = ev.occurrenceDate ?? startDate
            let occKey = "orig:\(Int64(occDate.timeIntervalSince1970 * 1000))"
            let attendees = (ev.attendees ?? []).map { att in
                let rawUrl = att.url.absoluteString.replacingOccurrences(of: "mailto:", with: "")
                return ExportedAttendee(
                    name: att.name ?? rawUrl,
                    email: rawUrl,
                    role: att.isCurrentUser ? "You" : "Attendee",
                    responseStatus: mapStatus(att.participantStatus)
                )
            }
            let selfAtt = (ev.attendees ?? []).first(where: { $0.isCurrentUser })
            let orgEmail = ev.organizer?.url.absoluteString.replacingOccurrences(of: "mailto:", with: "") ?? ""
            exported.append(ExportedEvent(
                accountId: "calendar:\(ev.calendar.calendarIdentifier)",
                sourceTitle: ev.calendar.source.title,
                sourceType: mapSourceType(ev.calendar.source.sourceType),
                calendarId: ev.calendar.calendarIdentifier,
                calendarTitle: ev.calendar.title,
                colorHex: hexColor(ev.calendar.cgColor),
                providerEventId: ev.eventIdentifier ?? UUID().uuidString,
                occurrenceKey: occKey,
                icalUid: ev.calendarItemExternalIdentifier ?? ev.eventIdentifier ?? UUID().uuidString,
                title: ev.title ?? "Untitled",
                notes: ev.notes ?? "",
                startMs: startMs,
                endMs: endMs,
                isAllDay: ev.isAllDay,
                isRecurring: ev.hasRecurrenceRules || ev.isDetached,
                organizerName: ev.organizer?.name ?? orgEmail,
                organizerEmail: orgEmail,
                rsvpStatus: selfAtt.map { mapStatus($0.participantStatus) } ?? "accepted",
                location: ev.location,
                url: ev.url?.absoluteString,
                attendees: attendees
            ))
        }
        cursor = chunkEnd
    }

    printJson(ExportPayload(calendars: exportedCalendars, events: exported))
}

func resolveWritableCalendar(store: EKEventStore, calendarId: String?) -> EKCalendar? {
    if let id = calendarId, !id.isEmpty, let cal = store.calendar(withIdentifier: id) {
        return cal.allowsContentModifications ? cal : nil
    }
    if let def = store.defaultCalendarForNewEvents, def.allowsContentModifications {
        return def
    }
    return store.calendars(for: .event).first(where: { $0.allowsContentModifications })
}

func applyFields(event: EKEvent, req: WriteEventRequest) {
    if let title = req.title { event.title = title }
    if let notes = req.notes { event.notes = notes }
    if let location = req.location { event.location = location }
    if let startMs = req.startMs {
        event.startDate = Date(timeIntervalSince1970: Double(startMs) / 1000.0)
    }
    if let endMs = req.endMs {
        event.endDate = Date(timeIntervalSince1970: Double(endMs) / 1000.0)
    }
    if let isAllDay = req.isAllDay { event.isAllDay = isAllDay }
    if let mins = req.reminderMinutes, mins >= 0 {
        event.alarms = [EKAlarm(relativeOffset: TimeInterval(-mins * 60))]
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

func runWriteCommand(mode: String) {
    guard let store = requestEventStore() else {
        writeFailure("calendar_permission_denied")
        return
    }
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
        do {
            try store.save(ev, span: .thisEvent, commit: true)
            let occDate: Date = ev.occurrenceDate ?? ev.startDate ?? Date()
            let occMs = Int64(occDate.timeIntervalSince1970 * 1000)
            printJson(WriteEventResponse(
                ok: true,
                error: nil,
                providerEventId: ev.eventIdentifier,
                icalUid: ev.calendarItemExternalIdentifier ?? ev.eventIdentifier,
                calendarId: cal.calendarIdentifier,
                calendarTitle: cal.title,
                occurrenceKey: "orig:\(occMs)"
            ))
        } catch {
            writeFailure("eventkit_save_failed")
        }
        return
    }
    guard let pid = req.providerEventId, !pid.isEmpty, let ev = store.event(withIdentifier: pid) else {
        writeFailure("event_not_found")
        return
    }
    guard ev.calendar.allowsContentModifications else {
        writeFailure("calendar_not_writable")
        return
    }
    if ev.hasRecurrenceRules {
        writeFailure("recurring_event_unsupported")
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
                providerEventId: pid,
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
    if let targetCalId = req.calendarId, !targetCalId.isEmpty, targetCalId != ev.calendar.calendarIdentifier {
        guard let nextCal = store.calendar(withIdentifier: targetCalId), nextCal.allowsContentModifications else {
            writeFailure("calendar_not_writable")
            return
        }
        ev.calendar = nextCal
    }
    applyFields(event: ev, req: req)
    do {
        try store.save(ev, span: .thisEvent, commit: true)
        let occDate: Date = ev.occurrenceDate ?? ev.startDate ?? Date()
        let occMs = Int64(occDate.timeIntervalSince1970 * 1000)
        printJson(WriteEventResponse(
            ok: true,
            error: nil,
            providerEventId: ev.eventIdentifier,
            icalUid: ev.calendarItemExternalIdentifier ?? ev.eventIdentifier,
            calendarId: ev.calendar.calendarIdentifier,
            calendarTitle: ev.calendar.title,
            occurrenceKey: "orig:\(occMs)"
        ))
    } catch {
        writeFailure("eventkit_save_failed")
    }
}

func dateArgument(_ name: String, defaultDaysFromNow: Double) -> Date {
    let args = CommandLine.arguments
    if let index = args.firstIndex(of: name), index + 1 < args.count, let ms = Double(args[index + 1]) {
        return Date(timeIntervalSince1970: ms / 1000)
    }
    return Date(timeIntervalSinceNow: defaultDaysFromNow * 86400)
}

let args = CommandLine.arguments
if args.count >= 2 && (args[1] == "--create" || args[1] == "--update" || args[1] == "--delete") {
    runWriteCommand(mode: args[1])
} else {
    runSnapshot(
        from: dateArgument("--from", defaultDaysFromNow: -30),
        to: dateArgument("--to", defaultDaysFromNow: 90)
    )
}
#else
print("{\"calendars\":[],\"events\":[]}")
#endif
