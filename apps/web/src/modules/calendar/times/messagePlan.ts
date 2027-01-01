import type { ChatSourceId } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/accounts/chatSources";
import { readMapPlace } from "@airdust/shared/links/webAddressNames";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import type { EventFormTarget, EventPlace } from "../eventForm/eventForm.ts";
import { startNewEvent } from "../eventForm/newEvent.ts";
import type { EventFormContext } from "../eventForm/useEventForm.ts";
import { parseDateKey, toDateKey } from "./calendarDates.ts";
import { atMinute, formatMinute, nameDay, toMinute } from "./formTimes.ts";
import { type MessageTime, nameMessagePlan } from "./messageTimes.ts";

const HOUR_MINUTES = 60;
const SHORT_MAP_LINK = /^https:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps)\//;

/** Names a time in a message the same way whatever the clock of this Mac says later. */
export function toSaidTime(time: MessageTime): string {
  const { dateKey, startMinute } = time.said ?? time;
  const day = `${dateKey} ${formatMinute(startMinute)}`;
  return time.said === undefined ? day : `${day} ${time.said.timeZone}`;
}

/** The start and the end of a plan. Without an end it takes an hour. */
export function toPlanTimes(time: MessageTime, useUtc: boolean) {
  const { dateKey, startMinute, lengthMinutes = HOUR_MINUTES } = time;
  const { endMinute = startMinute + lengthMinutes } = time;
  return {
    startAt: atMinute(dateKey, startMinute, useUtc),
    endAt: atMinute(dateKey, endMinute, useUtc),
    isAllDay: false,
  };
}

/** The place a map link in the message leads to. A short link only has the name its card shows. */
function findPlace({ blocks, links }: ChatEntry): EventPlace | undefined {
  for (const { href } of blocks.flatMap(({ spans }) => spans)) {
    const name = href === undefined ? undefined : readMapPlace(href);
    if (name !== undefined) return { kind: "place", name };
  }
  const card = links.find(({ url }) => SHORT_MAP_LINK.test(url));
  const [name = "", address] = card?.title.split(" · ") ?? [];
  return name === "" || name === "Google Maps" ? undefined : { kind: "place", name, address };
}

/** What the message says and who wrote it, for the notes of the event. */
export function writeNotes(msg: ChatEntry, source: ChatSourceId, useUtc: boolean): string {
  const words = msg.blocks.map(({ spans }) =>
    spans
      .map(({ text, href }) => (href === undefined || href === text ? text : `${text} (${href})`))
      .join(""),
  );
  const sentKey = toDateKey(msg.createdAt, useUtc);
  const sentAt = formatMinute(toMinute(msg.createdAt, sentKey, useUtc));
  const author = msg.isSelf ? "You" : msg.author;
  const day = nameDay(sentKey, "", "short");
  return [...words, `${author} on ${CHAT_SOURCE_NAMES[source]}, ${day}, ${sentAt}`].join("\n\n");
}

/** A new event filled in from a message, which it stays connected to. */
export function startMessagePlan(options: {
  readonly msg: ChatEntry;
  readonly time: MessageTime;
  readonly source: ChatSourceId;
  readonly accountId: string;
  readonly context: EventFormContext;
}): EventFormTarget {
  const { msg, time, source, accountId, context } = options;
  const { nowMs, useUtc, accounts } = context;
  const author = msg.isSelf ? "" : msg.author;
  const sentKey = toDateKey(msg.createdAt, useUtc);
  const { day, monthShort } = parseDateKey(sentKey);
  const sentAt = formatMinute(toMinute(msg.createdAt, sentKey, useUtc));
  return {
    ...startNewEvent({ dateKey: time.dateKey, nowMs, useUtc, accounts }),
    times: toPlanTimes(time, useUtc),
    filled: {
      title: nameMessagePlan(time.before) ?? author,
      place: findPlace(msg),
      withCall: false,
      notes: writeNotes(msg, source, useUtc),
      attached: [
        {
          kind: "channel",
          source,
          accountId,
          title: `${msg.isSelf ? "You" : msg.author}, ${String(day)} ${monthShort} ${sentAt}`,
          targetSection: "chats",
          targetId: msg.id,
          channelId: msg.channelId,
          threadParentId: msg.parentId,
          saidTime: toSaidTime(time),
        },
      ],
    },
  };
}
