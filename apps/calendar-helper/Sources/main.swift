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

func runSnapshot(daysBack: Int, daysAhead: Int) {
    let store = EKEventStore()
    let semaphore = DispatchSemaphore(value: 0)
    let box = AccessBox()
    store.requestFullAccessToEvents { ok, _ in
        box.granted = ok
        semaphore.signal()
    }
    semaphore.wait()
    guard box.granted else {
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
            colorHex: hexColor(cal.cgColor)
        )
    }

    let now = Date()
    let start = Calendar.current.date(byAdding: .day, value: -daysBack, to: now) ?? now
    let end = Calendar.current.date(byAdding: .day, value: daysAhead, to: now) ?? now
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

    let payload = ExportPayload(calendars: exportedCalendars, events: exported)
    let encoder = JSONEncoder()
    if let data = try? encoder.encode(payload), let text = String(data: data, encoding: .utf8) {
        print(text)
    }
}

runSnapshot(daysBack: 30, daysAhead: 90)
#else
print("{\"calendars\":[],\"events\":[]}")
#endif
