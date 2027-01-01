// @effect-diagnostics globalDate:off
import { isMe } from "../../search/searchNarrowing.ts";
import {
  ArgumentError,
  readDate,
  readLimitedCount,
  readPage,
  readSwitch,
  readText,
} from "./callArguments.ts";
import {
  describeCatchUp,
  describeList,
  describeSearch,
  LOOKED_AT_BUSY_TIMES,
} from "./describeUse.ts";
import type { Operation } from "./ScopeGuard.ts";

const DAY_MS = 86_400_000;
const CATCH_UP_LIMIT = { usual: 20, most: 50 };
const PERSON_LIMIT = { usual: 10, most: 50 };

function addDays(timestampMs: number, days: number): number {
  const date = new Date(timestampMs);
  return date.setDate(date.getDate() + days);
}

/** Reads that bring together what several lists hold. */
export const OVERVIEW_OPERATIONS: Readonly<Record<string, Operation>> = {
  catchUp: async (scoped, params) => {
    const nowMs = Date.now();
    const sinceMs = readDate(params, "since") ?? nowMs - DAY_MS;
    if (sinceMs > nowMs) throw new ArgumentError("since has to be in the past");
    const limit = readLimitedCount(params, CATCH_UP_LIMIT);
    const data = await scoped.catchUp({ sinceMs, nowMs, limit });
    const amount = data.waitingForAnswer.length + data.otherNew.length + data.today.length;
    return { ok: true, data, use: describeCatchUp(amount) };
  },
  person: async (scoped, params) => {
    const who = readText(params, "who");
    if (who === "") throw new ArgumentError("Give the name or address of a person in who");
    if (isMe(who)) {
      throw new ArgumentError("That is the person you work for. Use search with from: me");
    }
    const limit = readLimitedCount(params, PERSON_LIMIT);
    const outcome = await scoped.readPerson({ who, nowMs: Date.now(), limit });
    if (outcome.found !== "nobody") {
      return { ok: true, data: outcome, use: describeSearch({ query: who }) };
    }
    const message = `Nobody called ${who} was found. Try only a first or last name, or an address`;
    return { ok: false, code: "notFound", message };
  },
  "calendar.list": (scoped, params) => {
    const fromMs = readDate(params, "from") ?? Date.now();
    const toMs = readDate(params, "to") ?? addDays(fromMs, 7);
    if (toMs <= fromMs) throw new ArgumentError("to has to be a later date than from");
    if (readSwitch(params, "busy")) {
      const data = scoped.calendar.listBusyTimes({ fromMs, toMs });
      if (data !== undefined) return { ok: true, data, use: LOOKED_AT_BUSY_TIMES };
      const message = "No calendar can be read here, so nobody knows which time is free";
      return { ok: false, code: "notFound", message };
    }
    const list = scoped.calendar.listEvents({ fromMs, toMs }, readPage(params));
    return { ok: true, data: list, use: describeList("calendar", list.events.length) };
  },
};
