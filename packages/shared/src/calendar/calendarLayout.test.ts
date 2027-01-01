import { describe, expect, it } from "vite-plus/test";

import type { CalendarEventView } from "@airdust/contracts";

import {
  dedupeCalendarEvents,
  findOpenSlotHour,
  findOverlappingEvents,
  layoutCalendarDayEvents,
} from "./calendarLayout.ts";

const BASE_DAY = Date.UTC(2026, 11, 8, 0, 0);

function makeEvent(
  overrides: Partial<CalendarEventView> & {
    readonly id: string;
    readonly startHour: number;
    readonly durationMinutes: number;
  },
): CalendarEventView {
  const startAt = BASE_DAY + Math.round(overrides.startHour * 3_600_000);
  const endAt = startAt + overrides.durationMinutes * 60_000;
  const accountId = overrides.accountId ?? "calendar:work";
  return {
    id: overrides.id,
    accountId,
    calendarId: overrides.calendarId ?? "work",
    calendarLabel: overrides.calendarLabel ?? "Work",
    providerEventId: overrides.id,
    occurrenceKey: overrides.occurrenceKey ?? `orig:${String(startAt)}`,
    icalUid: overrides.icalUid ?? `uid-${overrides.id}`,
    owningAccounts: overrides.owningAccounts ?? [accountId],
    title: overrides.title ?? overrides.id,
    description: "",
    detail: "",
    dayLabel: "Tue",
    dayOfMonth: 8,
    dateKey: overrides.dateKey ?? "2026-12-08",
    startAt,
    endAt,
    startHour: overrides.startHour,
    durationMinutes: overrides.durationMinutes,
    timeRange: "10:00 – 11:00",
    isAllDay: false,
    isRecurring: false,
    isCancelled: false,
    canEdit: true,
    onlyInAirdust: false,
    pending: overrides.pending ?? false,
    rsvpStatus: overrides.rsvpStatus ?? "accepted",
    rsvpCapability: "calendar_handoff",
    past: false,
    conflictColumn: 0,
    conflictColumns: 1,
    attendees: [],
  };
}

describe("calendarLayout", () => {
  it("deduplicates matching icalUid across calendars while preserving owningAccounts", () => {
    const merged = dedupeCalendarEvents([
      makeEvent({
        id: "ev-arch",
        accountId: "calendar:work",
        icalUid: "uid-arch",
        occurrenceKey: "orig:1",
        calendarId: "work",
        startHour: 10.5,
        durationMinutes: 45,
      }),
      makeEvent({
        id: "ev-arch-dup",
        accountId: "teams:tidewell:dirk",
        icalUid: "uid-arch",
        occurrenceKey: "orig:1",
        calendarId: "teams",
        startHour: 10.5,
        durationMinutes: 45,
      }),
      makeEvent({
        id: "ev-dentist",
        accountId: "calendar:personal",
        icalUid: "uid-dentist",
        occurrenceKey: "orig:2",
        calendarId: "personal",
        startHour: 11,
        durationMinutes: 45,
      }),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.owningAccounts).toEqual(["calendar:work", "teams:tidewell:dirk"]);
    expect(merged[1]?.owningAccounts).toEqual(["calendar:personal"]);
  });

  it("assigns N-column conflict layout for 2-way and 3-way simultaneous overlaps", () => {
    const laidOut = layoutCalendarDayEvents([
      makeEvent({ id: "a", startHour: 10, durationMinutes: 60 }),
      makeEvent({ id: "b", startHour: 10.25, durationMinutes: 45 }),
      makeEvent({ id: "c", startHour: 10.5, durationMinutes: 30 }),
      makeEvent({ id: "d", startHour: 14, durationMinutes: 30 }),
    ]);
    const byId = new Map(laidOut.map((e) => [e.id, e]));
    expect(byId.get("a")?.conflictColumns).toBe(3);
    expect(byId.get("b")?.conflictColumns).toBe(3);
    expect(byId.get("c")?.conflictColumns).toBe(3);
    expect(
      new Set([
        byId.get("a")?.conflictColumn,
        byId.get("b")?.conflictColumn,
        byId.get("c")?.conflictColumn,
      ]).size,
    ).toBe(3);
    expect(byId.get("d")?.conflictColumns).toBe(1);
    expect(byId.get("d")?.conflictColumn).toBe(0);
  });

  it("detects cross-calendar overlaps and discovers an open slot", () => {
    const events = [
      makeEvent({ id: "standup", startHour: 9, durationMinutes: 30 }),
      makeEvent({ id: "arch", startHour: 10.5, durationMinutes: 45, rsvpStatus: "pending" }),
      makeEvent({ id: "dentist", startHour: 11, durationMinutes: 45 }),
    ];
    const target = events[1];
    expect(target).toBeDefined();
    if (target === undefined) return;
    const overlaps = findOverlappingEvents(target, events);
    expect(overlaps.map((e) => e.id)).toEqual(["dentist"]);

    const open = findOpenSlotHour({
      busy: [
        { startHour: 9, durationMinutes: 30 },
        { startHour: 11, durationMinutes: 45 },
      ],
      durationMinutes: 45,
      windowStartHour: 9,
      windowEndHour: 13,
      excludeHour: 10.5,
    });
    expect(open).toBe(9.5);
  });
});
