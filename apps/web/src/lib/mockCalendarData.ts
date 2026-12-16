import { PORTRAITS } from "./mockChatData.ts";
import type { CalendarEventItem, InboxItem, RsvpStatus } from "./workspaceTypes.ts";

export const MOCK_TODAY_DAY = 15;

export interface InviteMetadata {
  readonly dayLabel: string;
  readonly dayNum: string;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly hasOverlap: boolean;
  readonly attendees: ReadonlyArray<{
    readonly initials: string;
    readonly tint: "a" | "b" | "c" | "d" | "e";
    readonly avatarUrl: string;
    readonly name: string;
    readonly role?: string;
  }>;
}

export function getInviteMetadata(item: InboxItem, rsvpStatus: RsvpStatus): InviteMetadata {
  if (item.id === "invite-arch") {
    const timeText = rsvpStatus === "proposed" ? "10:00 – 10:45 (proposed)" : "10:30 – 11:15";
    return {
      dayLabel: "Tue",
      dayNum: "15",
      title: "Architecture sync",
      subtitle: `Tuesday, 15 Dec · ${timeText} · Teams meeting · Organized by Joris Verhoeven`,
      description:
        "Walking through the cold-start benchmarks and ledger sync latency ahead of Thursday’s release. Bring any open edge cases from this morning’s build.",
      hasOverlap: true,
      attendees: [
        {
          initials: "JV",
          tint: "e",
          avatarUrl: PORTRAITS.joris,
          name: "Joris Verhoeven",
          role: "Organizer",
        },
        { initials: "AK", tint: "a", avatarUrl: PORTRAITS.annelie, name: "Annelie Kruger" },
        { initials: "TM", tint: "c", avatarUrl: PORTRAITS.thabo, name: "Thabo Mokoena" },
      ],
    };
  }
  return {
    dayLabel: "Wed",
    dayNum: "16",
    title: item.sender,
    subtitle: `Wednesday, 16 Dec · ${item.time.replace("Wed ", "")} – 15:30 · Teams meeting · Organized by Annelie Kruger`,
    description:
      "Quick dry run of the Q4 board deck slides 6 and 9 ahead of Thursday’s board call.",
    hasOverlap: false,
    attendees: [
      {
        initials: "AK",
        tint: "a",
        avatarUrl: PORTRAITS.annelie,
        name: "Annelie Kruger",
        role: "Organizer",
      },
      { initials: "SH", tint: "b", avatarUrl: PORTRAITS.sanne, name: "Sanne Hoekstra" },
    ],
  };
}

export const CALENDAR_EVENTS: ReadonlyArray<CalendarEventItem> = [
  {
    id: "ev-triage",
    title: "Release triage",
    timeRange: "10:00 – 10:30",
    detail: "Tidewell Teams",
    dayOfMonth: 14,
    startHour: 10,
    durationMinutes: 30,
    calendarId: "teams",
    past: true,
  },
  {
    id: "ev-standup",
    title: "Standup",
    timeRange: "09:00 – 09:30",
    detail: "Teams",
    dayOfMonth: 15,
    startHour: 9,
    durationMinutes: 30,
    calendarId: "teams",
    past: true,
  },
  {
    id: "ev-arch",
    title: "Architecture sync",
    timeRange: "10:30 – 11:15",
    detail: "Joris Verhoeven",
    dayOfMonth: 15,
    startHour: 10.5,
    durationMinutes: 45,
    calendarId: "work",
    inviteId: "invite-arch",
    pending: true,
    conflictColumn: 0,
  },
  {
    id: "ev-dentist",
    title: "Dentist",
    timeRange: "11:00 – 11:45",
    detail: "Dr. Meyer",
    dayOfMonth: 15,
    startHour: 11,
    durationMinutes: 45,
    calendarId: "personal",
    conflictColumn: 1,
  },
  {
    id: "ev-runway",
    title: "Q4 runway sign-off",
    timeRange: "14:00 – 14:30",
    detail: "Annelie Kruger",
    dayOfMonth: 15,
    startHour: 14,
    durationMinutes: 30,
    calendarId: "work",
  },
  {
    id: "ev-crit",
    title: "Design crit: website polish",
    timeRange: "16:00 – 16:30",
    detail: "Sanne, Ines",
    dayOfMonth: 15,
    startHour: 16,
    durationMinutes: 30,
    calendarId: "teams",
  },
  {
    id: "ev-wed-standup",
    title: "Standup",
    timeRange: "09:00 – 09:30",
    detail: "Teams",
    dayOfMonth: 16,
    startHour: 9,
    durationMinutes: 30,
    calendarId: "teams",
  },
  {
    id: "ev-board-dryrun",
    title: "Board dry run",
    timeRange: "15:00 – 15:30",
    detail: "Annelie Kruger",
    dayOfMonth: 16,
    startHour: 15,
    durationMinutes: 30,
    calendarId: "work",
    inviteId: "invite-board",
    pending: true,
  },
  {
    id: "ev-board-call",
    title: "Q4 board call",
    timeRange: "11:00 – 12:00",
    detail: "Annelie Kruger · Tidewell",
    dayOfMonth: 17,
    startHour: 11,
    durationMinutes: 60,
    calendarId: "work",
  },
  {
    id: "ev-notarize",
    title: "Notarization review",
    timeRange: "16:00 – 16:30",
    detail: "Thabo Mokoena",
    dayOfMonth: 17,
    startHour: 16,
    durationMinutes: 30,
    calendarId: "teams",
  },
  {
    id: "ev-wrapup",
    title: "Design wrap-up",
    timeRange: "10:30 – 11:00",
    detail: "Sanne, Ines",
    dayOfMonth: 18,
    startHour: 10.5,
    durationMinutes: 30,
    calendarId: "teams",
  },
];
