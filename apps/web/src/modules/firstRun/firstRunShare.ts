import type { FirstReadCount } from "@airdust/contracts";

import type { AccountSummary, ConfiguredSourceId } from "../../workspace/workspaceTypes.ts";
import { pluralCount } from "./firstRunSyncCounts.ts";

type FirstReads = Readonly<Record<string, FirstReadCount>>;

/** About how long each source takes to read, next to the others. */
const WEIGHTS: Readonly<Record<ConfiguredSourceId, number>> = {
  mail: 4,
  teams: 4,
  slack: 4,
  whatsapp: 2,
  calendar: 2,
  notes: 1,
  reminders: 1,
};

/** How much of a source that is still being read is here already, from 0 to 1. */
export function measureShare(
  id: ConfiguredSourceId,
  reading: {
    readonly firstReads: FirstReads;
    readonly matching: ReadonlyArray<AccountSummary>;
    readonly count: number;
  },
): number {
  const { firstReads, matching, count } = reading;
  if (id === "mail") return firstReads["mail"]?.share ?? 0;
  if (id === "calendar" || id === "notes" || id === "reminders") return count > 0 ? 0.9 : 0;
  const shares = matching.map(({ id: accountId, freshness }) =>
    freshness === "unavailable" ? (firstReads[accountId]?.share ?? 0) : 1,
  );
  return shares.reduce((total, share) => total + share, 0) / Math.max(1, shares.length);
}

/** Says how far a source is in its own numbers, with its ring, once it knows how much there is. */
export function describeFirstRead(
  id: ConfiguredSourceId,
  firstReads: FirstReads,
  matching: ReadonlyArray<AccountSummary>,
): { readonly label: string; readonly ringShare: number } | undefined {
  const ids = id === "mail" ? ["mail"] : matching.map((account) => account.id);
  const counts = ids.flatMap((key) => firstReads[key] ?? []);
  const total = counts.reduce((sum, count) => sum + count.total, 0);
  if (total === 0) return undefined;
  const done = counts.reduce((sum, count) => sum + count.done, 0);
  const noun =
    id === "mail" ? pluralCount(total, "email", "emails") : pluralCount(total, "chat", "chats");
  return { label: `${done.toLocaleString("en-US")} of ${noun}`, ringShare: done / total };
}

/** How much of everything is here, with what takes longer counting for more. */
export function measureEverything(
  rows: ReadonlyArray<{ readonly id: ConfiguredSourceId; readonly ratio: number }>,
): number {
  const all = rows.reduce((sum, { id }) => sum + WEIGHTS[id], 0);
  if (all === 0) return 0;
  return rows.reduce((sum, { id, ratio }) => sum + WEIGHTS[id] * ratio, 0) / all;
}
