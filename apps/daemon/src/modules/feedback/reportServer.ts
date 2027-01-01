// @effect-diagnostics globalFetch:off globalTimers:off
import * as Schema from "effect/Schema";

import { FeedbackNews, type FeedbackReport } from "@airdust/contracts";

const PUBLIC_SERVER = "https://airdust-reports.stoff.dev";
const SEND_TIMEOUT_MS = 60_000;

const decodeNews = Schema.decodeUnknownSync(
  Schema.Struct({ news: Schema.Record(Schema.String, FeedbackNews) }),
);

/** Where reports go. Nowhere with made-up data or during development, unless a server is named. */
function findServer(isLive: boolean): string | undefined {
  const named = process.env["AIRDUST_FEEDBACK_URL"];
  return named ?? (isLive && process.platform === "darwin" ? PUBLIC_SERVER : undefined);
}

/** The server read a report and will never take it, however often it is sent. */
class ReportRefused extends Schema.TaggedError<ReportRefused>()("ReportRefused", {
  message: Schema.String,
}) {}

export const isReportRefused = Schema.is(ReportRefused);

/** Talks to the server that turns reports into issues. */
export class ReportServer {
  readonly isKnown: boolean;
  private readonly address: string | undefined;
  private readonly stopping = new AbortController();

  constructor(isLive: boolean) {
    this.address = findServer(isLive);
    this.isKnown = this.address !== undefined;
  }

  stop(): void {
    this.stopping.abort();
  }

  /** Sends a report. Sending it again with the same ticket changes nothing. */
  async send(ticket: string, report: FeedbackReport): Promise<void> {
    await this.post("/reports", { ticket, report });
  }

  /** Tells that something which should be fixed still happens. */
  async sayStillHappens(ticket: string, trace: FeedbackReport["trace"]): Promise<void> {
    await this.post("/reports/again", { ticket, trace });
  }

  /** Asks how reports stand, by ticket. */
  async fetchNews(tickets: ReadonlyArray<string>): Promise<Readonly<Record<string, FeedbackNews>>> {
    return decodeNews(await this.post("/news", { tickets })).news;
  }

  private async post(path: string, body: unknown): Promise<unknown> {
    if (this.address === undefined) throw new Error("There is no server for reports here");
    const response = await fetch(`${this.address}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "Airdust" },
      body: JSON.stringify(body),
      signal: AbortSignal.any([AbortSignal.timeout(SEND_TIMEOUT_MS), this.stopping.signal]),
    });
    if (response.status === 400) {
      throw new ReportRefused({ message: "The server for reports refused this" });
    }
    if (!response.ok) throw new Error(`The server for reports said ${String(response.status)}`);
    return response.json();
  }
}
