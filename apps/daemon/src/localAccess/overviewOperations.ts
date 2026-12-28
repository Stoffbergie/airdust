// @effect-diagnostics globalDate:off
import { ArgumentError, readDate, readLimitedCount } from "./callArguments.ts";
import { describeCatchUp } from "./describeUse.ts";
import type { Operation } from "./ScopeGuard.ts";

const DAY_MS = 86_400_000;
const CATCH_UP_LIMIT = { usual: 20, most: 50 };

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
};
