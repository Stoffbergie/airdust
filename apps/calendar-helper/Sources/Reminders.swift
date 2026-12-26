#if canImport(EventKit)
import EventKit
import Foundation

struct WriteReminderRequest: Decodable {
    let reminderId: String
    let expectedTitle: String
    let isCompleted: Bool?
    let dueMs: Int64?
}

struct CreateReminderRequest: Decodable {
    let title: String
    let notes: String?
    let dueMs: Int64?
}

struct WriteReminderResponse: Encodable {
    let ok: Bool
    let error: String?
    var reminderId: String?
}

func reminderFailure(_ code: String) {
    printJson(WriteReminderResponse(ok: false, error: code))
}

/// Says why reminders cannot be used, without ever asking macOS for access.
func reminderAccessProblem() -> String? {
    switch EKEventStore.authorizationStatus(for: .reminder) {
    case .fullAccess: return nil
    case .notDetermined: return "reminders_access_not_asked"
    default: return "reminders_permission_denied"
    }
}

/// Tells whether reminders can be changed, without ever asking macOS for access.
func reportReminderAccess() {
    let problem = reminderAccessProblem()
    printJson(WriteReminderResponse(ok: problem == nil, error: problem))
}

/// Lets macOS ask the person for access. Only runs when they chose to allow it.
func askForReminderAccess() {
    let store = EKEventStore()
    let semaphore = DispatchSemaphore(value: 0)
    withExtendedLifetime(store) {
        store.requestFullAccessToReminders { _, _ in semaphore.signal() }
        semaphore.wait()
    }
    reportReminderAccess()
}

/// Moves the due date, and alerts set for a moment move along with it. An all-day reminder that gets
/// a time alerts at that time instead of on the day itself, and its alerts on other days move by
/// whole days. A reminder without any alert gets one, the way a time set in Reminders does.
func moveReminder(_ reminder: EKReminder, to due: Date) {
    let before = reminder.dueDateComponents
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = before?.timeZone ?? TimeZone.current
    let dueBefore = before.flatMap { calendar.date(from: $0) }
    var components = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: due)
    components.calendar = calendar
    components.timeZone = calendar.timeZone
    if let start = reminder.startDateComponents.flatMap({ calendar.date(from: $0) }),
        start == dueBefore || start > due
    {
        reminder.startDateComponents = components
    }
    reminder.dueDateComponents = components
    let alarms = reminder.alarms ?? []
    if alarms.isEmpty {
        reminder.addAlarm(EKAlarm(absoluteDate: due))
    } else if let dueBefore, alarms.contains(where: { $0.absoluteDate != nil }) {
        reminder.alarms = before?.hour == nil
            ? moveAllDayAlarms(alarms, from: dueBefore, to: due, in: calendar)
            : alarms.map { moveAlarm($0, by: due.timeIntervalSince(dueBefore)) }
    }
}

func moveAlarm(_ alarm: EKAlarm, by interval: TimeInterval) -> EKAlarm {
    if let date = alarm.absoluteDate { alarm.absoluteDate = date.addingTimeInterval(interval) }
    return alarm
}

func moveAllDayAlarms(
    _ alarms: [EKAlarm], from day: Date, to due: Date, in calendar: Calendar
) -> [EKAlarm] {
    let days = calendar.dateComponents(
        [.day], from: calendar.startOfDay(for: day), to: calendar.startOfDay(for: due)
    ).day ?? 0
    let kept = alarms.filter { alarm in
        guard let date = alarm.absoluteDate else { return true }
        return !calendar.isDate(date, inSameDayAs: day)
    }
    for alarm in kept {
        guard let date = alarm.absoluteDate else { continue }
        alarm.absoluteDate = calendar.date(byAdding: .day, value: days, to: date)
    }
    return kept + [EKAlarm(absoluteDate: due)]
}

/// Adds a reminder to the list Apple Reminders uses for new ones.
func createReminder(from stdinData: Data) {
    guard let req = try? JSONDecoder().decode(CreateReminderRequest.self, from: stdinData) else {
        reminderFailure("invalid_request_json")
        return
    }
    let store = EKEventStore()
    guard let list = store.defaultCalendarForNewReminders() else {
        reminderFailure("reminder_not_writable")
        return
    }
    let reminder = EKReminder(eventStore: store)
    reminder.calendar = list
    reminder.title = req.title
    reminder.notes = req.notes
    if let dueMs = req.dueMs {
        moveReminder(reminder, to: Date(timeIntervalSince1970: Double(dueMs) / 1000.0))
    }
    do {
        try store.save(reminder, commit: true)
        printJson(WriteReminderResponse(ok: true, error: nil, reminderId: reminder.calendarItemIdentifier))
    } catch {
        reminderFailure("reminder_save_failed")
    }
}

/// Changes or deletes one reminder. Refuses when it is not the reminder the person was looking at.
func runReminderCommand(mode: String) {
    if let problem = reminderAccessProblem() {
        reminderFailure(problem)
        return
    }
    let stdinData = FileHandle.standardInput.readDataToEndOfFile()
    if mode == "--reminder-create" {
        createReminder(from: stdinData)
        return
    }
    guard let req = try? JSONDecoder().decode(WriteReminderRequest.self, from: stdinData) else {
        reminderFailure("invalid_request_json")
        return
    }
    let store = EKEventStore()
    guard let reminder = store.calendarItem(withIdentifier: req.reminderId) as? EKReminder else {
        reminderFailure("reminder_not_found")
        return
    }
    guard (reminder.title ?? "") == req.expectedTitle else {
        reminderFailure("reminder_changed")
        return
    }
    guard reminder.calendar.allowsContentModifications else {
        reminderFailure("reminder_not_writable")
        return
    }
    do {
        if mode == "--reminder-delete" {
            try store.remove(reminder, commit: true)
        } else {
            if let dueMs = req.dueMs {
                moveReminder(reminder, to: Date(timeIntervalSince1970: Double(dueMs) / 1000.0))
            }
            if let isCompleted = req.isCompleted { reminder.isCompleted = isCompleted }
            try store.save(reminder, commit: true)
        }
        printJson(WriteReminderResponse(ok: true, error: nil))
    } catch {
        reminderFailure("reminder_save_failed")
    }
}
#endif
