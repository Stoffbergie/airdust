// @effect-diagnostics globalFetch:off globalTimers:off
import * as Schema from "effect/Schema";

import { FeedbackNews, type FeedbackReport } from "@airdust/contracts";

const PUBLIC_SERVER = "https://airdust-reports.stoff.dev";
const SEND_TIMEOUT_MS = 60_000;

const decodeNews = Schema.decodeUnknownSync(
  Schema.Struct({ news: Schema.Record(Schema.String, FeedbackNews) }),
);

/** Where reports go. Nowhere during development, unless a server is named. */
function findServer(): string | undefined {
  const named = process.env["AIRDUST_FEEDBACK_URL"];
  return named ?? (process.platform === "darwin" ? PUBLIC_SERVER : undefined);
}

/** The server read a report and will never take it, however often it is sent. */
class ReportRefused extends Schema.TaggedError<ReportRefused>()("ReportRefused", {
  message: Schema.String,
}) {}

export const isReportRefused = Schema.is(ReportRefused);

async function post(path: string, body: unknown): Promise<unknown> {
  const server = findServer();
  if (server === undefined) throw new Error("There is no server for reports here");
  const response = await fetch(`${server}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "Airdust" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (response.status === 400)
    throw new ReportRefused({ message: "The server for reports refused this" });
  if (!response.ok) throw new Error(`The server for reports said ${String(response.status)}`);
  return response.json();
}

/** Sends a report. Sending it again with the same ticket changes nothing. */
export async function postReport(ticket: string, report: FeedbackReport): Promise<void> {
  await post("/reports", { ticket, report });
}

/** Tells that something which should be fixed still happens. */
export async function postStillHappens(
  ticket: string,
  trace: FeedbackReport["trace"],
): Promise<void> {
  await post("/reports/again", { ticket, trace });
}

/** Asks how reports stand, by ticket. */
export async function fetchNews(
  tickets: ReadonlyArray<string>,
): Promise<Readonly<Record<string, FeedbackNews>>> {
  return decodeNews(await post("/news", { tickets })).news;
}
