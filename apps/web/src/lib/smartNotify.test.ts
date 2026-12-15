import { describe, expect, it } from "vite-plus/test";

import type { CalendarEvent, Conversation, IncomingMessageNotice } from "@teamdust/contracts";

import { isInActiveMeeting, shouldDeliverDesktopNotification } from "./smartNotify.ts";

const NOW_MS = Date.parse("2026-12-15T10:30:00.000Z");

const baseConversation: Conversation = {
  id: "19:conv@unq.gbl.spaces",
  tenantId: "tenant-acme",
  kind: "dm",
  title: "Maya Lin",
  teamId: null,
  teamName: null,
  channelName: null,
  lastMessageText: "Hey",
  lastMessageAt: "2026-12-15T10:29:00.000Z",
  lastMessageFrom: "Maya Lin",
  unreadCount: 1,
  isUnread: true,
  favorite: false,
  muted: false,
  saved: false,
  snoozedUntil: null,
  memberCount: 2,
  members: [],
  otherMri: "8:orgid:maya",
  consumptionHorizon: null,
};

const baseIncoming: IncomingMessageNotice = {
  messageId: "m-1",
  fromDisplayName: "Maya Lin",
  preview: "Quick question",
  isSelf: false,
  mentionsSelf: false,
};

const activeMeeting: CalendarEvent = {
  id: "evt-1",
  tenantId: "tenant-acme",
  subject: "Design Review",
  organizerName: "Maya Lin",
  organizerEmail: "maya@acme.dev",
  startAt: "2026-12-15T10:00:00.000Z",
  endAt: "2026-12-15T11:00:00.000Z",
  isAllDay: false,
  location: null,
  joinUrl: null,
  conversationId: null,
  responseStatus: "accepted",
  isOnlineMeeting: true,
  attendees: [],
};

describe("isInActiveMeeting", () => {
  it("returns true for an accepted non-all-day meeting covering nowMs", () => {
    expect(isInActiveMeeting([activeMeeting], NOW_MS)).toBe(true);
  });

  it("ignores all-day events and declined meetings", () => {
    expect(
      isInActiveMeeting(
        [
          { ...activeMeeting, id: "all-day", isAllDay: true },
          { ...activeMeeting, id: "declined", responseStatus: "declined" },
        ],
        NOW_MS,
      ),
    ).toBe(false);
  });

  it("returns false once nowMs reaches endAt", () => {
    expect(isInActiveMeeting([activeMeeting], Date.parse(activeMeeting.endAt))).toBe(false);
  });
});

describe("shouldDeliverDesktopNotification", () => {
  it("delivers routine messages when not in focus mode", () => {
    expect(
      shouldDeliverDesktopNotification({
        conversation: baseConversation,
        incoming: baseIncoming,
        inCall: false,
        inMeeting: false,
        availability: "Available",
      }),
    ).toBe(true);
  });

  it("suppresses routine messages during an active call, meeting, or Do Not Disturb", () => {
    for (const focus of [
      { inCall: true, inMeeting: false, availability: "Available" as const },
      { inCall: false, inMeeting: true, availability: "Available" as const },
      { inCall: false, inMeeting: false, availability: "DoNotDisturb" as const },
    ]) {
      expect(
        shouldDeliverDesktopNotification({
          conversation: baseConversation,
          incoming: baseIncoming,
          ...focus,
        }),
      ).toBe(false);
    }
  });

  it("lets direct @mentions and favorite conversations break through calls and meetings", () => {
    expect(
      shouldDeliverDesktopNotification({
        conversation: baseConversation,
        incoming: { ...baseIncoming, mentionsSelf: true },
        inCall: true,
        inMeeting: true,
        availability: "DoNotDisturb",
      }),
    ).toBe(true);

    expect(
      shouldDeliverDesktopNotification({
        conversation: { ...baseConversation, favorite: true },
        incoming: baseIncoming,
        inCall: true,
        inMeeting: false,
        availability: "Available",
      }),
    ).toBe(true);
  });

  it("always suppresses muted conversations even on @mentions or favorites", () => {
    expect(
      shouldDeliverDesktopNotification({
        conversation: { ...baseConversation, muted: true, favorite: true },
        incoming: { ...baseIncoming, mentionsSelf: true },
        inCall: false,
        inMeeting: false,
        availability: "Available",
      }),
    ).toBe(false);
  });
});
