// @effect-diagnostics globalDate:off
/** What Slack's clock said last, and when that was by a clock that nobody can set. */
let lastSeen: { readonly slackMs: number; readonly atMs: number } | undefined;

/** Remembers the time Slack put on an answer. */
export function noteSlackTime(response: Response): void {
  const slackMs = Date.parse(response.headers.get("date") ?? "");
  if (Number.isFinite(slackMs)) lastSeen = { slackMs, atMs: performance.now() };
}

/** The time by Slack's clock, so that a wrong clock here does not hide any messages. */
export function readSlackTime(): number {
  if (lastSeen === undefined) return Date.now();
  return lastSeen.slackMs + (performance.now() - lastSeen.atMs);
}
