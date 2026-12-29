import type { TraceReason, TraceStep } from "@airdust/contracts";

const REASON_BY_WORDS: ReadonlyArray<readonly [RegExp, TraceReason]> = [
  [/^closed$/, "closed"],
  [/timed? ?out|did not answer|not responding|ETIMEDOUT/i, "timeout"],
  [/offline|never_connected|no connection|fetch failed|ENOTFOUND|ENETUNREACH/i, "offline"],
  [/not found|no longer|missing|unknown|ENOENT/i, "not-found"],
  [/denied|permission|not allowed|signed_out|forbidden|EACCES|EPERM/i, "denied"],
  [/refused|invalid|cannot|already|rejected/i, "refused"],
];

/** Reads why something failed from its message, which itself stays on this Mac. */
function classifyReason(message: string): TraceReason {
  return REASON_BY_WORDS.find(([words]) => words.test(message))?.[1] ?? "other";
}

/** The line of Airdust an error comes from, without the folder it runs in. */
function readPlace(error: Error): string | undefined {
  const { stack = "", message } = error;
  const frames = stack.slice(stack.indexOf(message) + message.length).split("\n");
  for (const frame of frames) {
    const path = /^\s+at .*?((?:file:|https?:|app:|airdust:|\/)[^()]+:\d+:\d+)\)?$/.exec(
      frame,
    )?.[1];
    const place = path
      ?.split("/")
      .at(-1)
      ?.replace(/\?[^:]*/, "");
    if (place !== undefined && /^[\w-]{1,60}\.(ts|tsx|js|mjs):\d{1,7}:\d{1,7}$/.test(place)) {
      return place;
    }
  }
  return undefined;
}

/** What can be told about a failure without repeating anything it says. */
export function describeFailure(error: unknown): Pick<TraceStep, "failed" | "fault" | "place"> {
  if (!(error instanceof Error)) return { failed: classifyReason(String(error)) };
  const { name } = error;
  return {
    failed: classifyReason(error.message),
    fault: /^[A-Z][A-Za-z]{0,40}$/.test(name) ? name : "Error",
    place: readPlace(error),
  };
}
