// @effect-diagnostics globalDate:off
import { formatDayLabel } from "@airdust/shared/inbox/inboxTime";

import type { AgentConnection } from "../../workspace/workspaceTypes.ts";

type Activity = AgentConnection["activity"][number];

const LOOKS = new Set<Activity["kind"]>(["read", "file", "list", "search"]);

/** Whether an agent only looked, and changed or sent nothing. */
export function isLook({ kind }: Activity): boolean {
  return LOOKS.has(kind);
}

/** Something an agent did, or everything it looked at until it did something again. */
export interface ActivityStep {
  /** That of its oldest entry, so that it stays the same step when the agent looks at more. */
  readonly id: string;
  readonly at: number;
  readonly entries: ReadonlyArray<Activity>;
}

/** What an agent did in one day, the newest first. */
export interface ActivityDay {
  /** Stays the same when "Today" becomes "Yesterday". */
  readonly key: string;
  readonly day: string;
  readonly steps: ReadonlyArray<ActivityStep>;
}

function joinLooks(entries: ReadonlyArray<Activity>): ReadonlyArray<ActivityStep> {
  const steps: Array<ActivityStep> = [];
  for (const entry of entries) {
    const last = steps.at(-1);
    if (last !== undefined && isLook(entry) && last.entries.every(isLook)) {
      steps[steps.length - 1] = { ...last, id: entry.id, entries: [...last.entries, entry] };
    } else {
      steps.push({ id: entry.id, at: entry.at, entries: [entry] });
    }
  }
  return steps;
}

/** Puts what an agent did under its days, with looks together so that drafts and answers stand out. */
export function groupActivity(
  activity: ReadonlyArray<Activity>,
  nowMs = Date.now(),
): ReadonlyArray<ActivityDay> {
  const days = Map.groupBy(activity, ({ at }) => new Date(at).toDateString());
  return [...days].map(([key, entries]) => ({
    key,
    day: formatDayLabel(entries[0]?.at ?? nowMs, nowMs),
    steps: joinLooks(entries),
  }));
}

/** How reading one thing is described, such as "Read this draft". A conversation has a count. */
const READ_THIS = /^Read this (\w+)$/;

const LOOK_LIST = new Intl.ListFormat("en-GB");

function count(amount: number, word: string): string {
  return amount === 1 ? `1 ${word}` : `${String(amount)} ${word}s`;
}

/** Counts what differs in what it is about, how it was limited or, for a file, where it was. */
function countThings(entries: ReadonlyArray<Activity>, kind: Activity["kind"]): number {
  const things = entries
    .filter((entry) => entry.kind === kind)
    .map(({ title, description, targetInboxId, targetChannelId }) =>
      JSON.stringify([title, description, targetInboxId, targetChannelId]),
    );
  return new Set(things).size;
}

/** Sums up several looks: how much was read, and for how many things it searched. */
export function summarizeLooks(entries: ReadonlyArray<Activity>): string {
  const read = entries.filter(({ kind }) => kind === "read");
  const items = new Map(
    read.map((entry) => [
      entry.targetChannelId ?? entry.targetInboxId ?? entry.id,
      READ_THIS.exec(entry.description)?.[1] ?? "conversation",
    ]),
  );
  const files = countThings(entries, "file");
  const amounts = [
    ...[...Map.groupBy(items.values(), (word) => word)].map(([word, { length }]) =>
      count(length, word),
    ),
    ...(files > 0 ? [count(files, "file")] : []),
  ];
  const searches = countThings(entries, "search");
  const parts = [
    ...(amounts.length > 0 ? [`read ${LOOK_LIST.format(amounts)}`] : []),
    ...(searches > 0 ? [`searched for ${count(searches, "thing")}`] : []),
  ];
  const text = parts.length > 0 ? parts.join(", ") : "looked at lists";
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** Names what was looked at, each once. */
export function nameLooks(entries: ReadonlyArray<Activity>): string {
  return [...new Set(entries.flatMap(({ title }) => (title === undefined ? [] : [title])))].join(
    ", ",
  );
}
