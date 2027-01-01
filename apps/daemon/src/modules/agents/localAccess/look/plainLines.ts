// @effect-diagnostics globalDate:off
import { formatLocalIso } from "../../scoped/ScopedItem.ts";
import { excerpt } from "../../scoped/scopedPages.ts";

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const WEEKDAYS = "Sun Mon Tue Wed Thu Fri Sat".split(" ");
const LINE_LENGTH = 160;

/** Writes the day of a local time like `Tue 29 Dec`, with the year when that is another one. */
export function writeDay(at: string, now: string): string {
  const [year = "", month = "", day = ""] = at.slice(0, 10).split("-");
  const weekday = WEEKDAYS[new Date(`${at.slice(0, 10)}T00:00Z`).getUTCDay()] ?? "";
  const name = `${weekday} ${String(Number(day))} ${MONTHS[Number(month) - 1] ?? ""}`;
  return now.startsWith(year) ? name : `${name} ${year}`;
}

/** Writes a local time as short as it is clear: only the clock when it is today. */
export function writeTime(at: string, now: string): string {
  const clock = at.slice(11, 16);
  if (at.slice(0, 10) === now.slice(0, 10)) return clock || "today";
  return clock === "" ? writeDay(at, now) : `${writeDay(at, now)} ${clock}`;
}

/** Writes when it is now, with the time zone that all times of an answer are in. */
export function writeNow(nowMs: number): string {
  const now = formatLocalIso(nowMs);
  return `Now ${writeDay(now, "")}, ${now.slice(11, 16)} (UTC${now.slice(19)})`;
}

/** Writes a text that somebody else chose in one line, so that it cannot look like more of them. */
export function oneLine(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

/** Quotes what somebody wrote in one line, so that it cannot be taken for anything else. */
export function quote(text: string): string {
  const line = oneLine(excerpt(text, LINE_LENGTH)).replaceAll('"', "'");
  return line === "" ? "" : `"${line}"`;
}

/** Sets a text apart from the lines around it, so that no line of it can be taken for one of them. */
export function indent(text: string): string {
  return text.trim().replaceAll(/\s*[\n\r\u2028\u2029]+/g, "\n  ");
}

/** Joins the parts of a line that there are. */
export function joinParts(parts: ReadonlyArray<string | undefined>, separator = ", "): string {
  return parts.filter((part) => part !== undefined && part !== "").join(separator);
}
