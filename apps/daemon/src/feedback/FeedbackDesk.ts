// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";

import type { FeedbackReport, FeedbackReportView, FeedbackTrace } from "@airdust/contracts";

import {
  listStoredReports,
  removeStoredReport,
  type StoredReport,
  writeStoredReport,
} from "./reportFiles.ts";
import { fetchNews, isReportRefused, postReport, postStillHappens } from "./reportServer.ts";

/** A report nobody looks at is asked about a few times a day, and only when a window is used. */
const NEWS_GAP_MS = 3 * 60 * 60_000;
const NEWS_GAP_WHILE_LOOKING_MS = 60_000;
const SEND_AGAIN_MS = 60_000;
const MAX_FOLLOWED = 20;
const MAX_TITLE_LETTERS = 70;

function writeTitle(text: string): string {
  const sentence = /^.*?(?=[.!?](\s|$)|\n|$)/.exec(text.trim())?.[0] ?? "";
  if (sentence.length <= MAX_TITLE_LETTERS) return sentence;
  return `${sentence.slice(0, MAX_TITLE_LETTERS - 1).trimEnd()}…`;
}

function isOlder(version: string, than: string): boolean {
  return version.localeCompare(than, "en", { numeric: true }) < 0;
}

function viewReport(stored: StoredReport): FeedbackReportView {
  const { id, title, createdAt, state, version, note, isNews } = stored;
  return { id, title, createdAt, state, version, note, isNews };
}

/** Keeps the reports of this Mac, sends them once there is a connection and asks how they stand. */
export class FeedbackDesk {
  private readonly dataDir: string;
  private readonly onChanged: () => void;
  private askedNewsAtMs = 0;
  private triedSendingAtMs = 0;
  private sending: Promise<void> | undefined;

  constructor(options: { readonly dataDir: string; readonly onChanged: () => void }) {
    this.dataDir = options.dataDir;
    this.onChanged = options.onChanged;
  }

  /** Lists the reports, after asking how they stand when that was a while ago. */
  async list(isLooking: boolean, runningVersion: string): Promise<Array<FeedbackReportView>> {
    if (Date.now() - this.triedSendingAtMs > SEND_AGAIN_MS) await this.sendWaiting();
    this.tellAfterUpdate(runningVersion);
    await this.lookForNews(isLooking ? NEWS_GAP_WHILE_LOOKING_MS : NEWS_GAP_MS);
    return listStoredReports(this.dataDir).map(viewReport);
  }

  /** Keeps a report and sends it now, or later when that does not work. */
  async send(report: FeedbackReport): Promise<FeedbackReportView> {
    const id = NodeCrypto.randomUUID();
    writeStoredReport(this.dataDir, {
      id,
      ticket: NodeCrypto.randomBytes(24).toString("hex"),
      title: writeTitle(report.text),
      createdAt: Date.now(),
      state: "waiting",
      isNews: false,
      report,
    });
    await this.sending;
    await this.sendWaiting();
    return viewReport(this.find(id));
  }

  /** Takes a report back that was not sent yet, and gives it back to go on writing. */
  async takeBack(id: string): Promise<FeedbackReport> {
    await this.sending;
    const stored = this.find(id);
    if (stored.state !== "waiting" || stored.report === undefined) {
      throw new Error("That report was already sent");
    }
    removeStoredReport(this.dataDir, stored);
    return stored.report;
  }

  async reopen(id: string, trace: FeedbackTrace): Promise<FeedbackReportView> {
    const stored = this.find(id);
    await postStillHappens(stored.ticket, trace);
    const { version: _version, note: _note, ...rest } = stored;
    const reopened: StoredReport = { ...rest, state: "sent", isNews: false };
    writeStoredReport(this.dataDir, reopened);
    return viewReport(reopened);
  }

  markSeen(runningVersion: string): void {
    for (const stored of listStoredReports(this.dataDir)) {
      if (!stored.isNews) continue;
      const isAwaitingUpdate =
        stored.version !== undefined && isOlder(runningVersion, stored.version);
      writeStoredReport(this.dataDir, { ...stored, isNews: false, isAwaitingUpdate });
    }
  }

  /** Tells about a fix again once its version runs here, to hear whether it helped. */
  private tellAfterUpdate(runningVersion: string): void {
    for (const stored of listStoredReports(this.dataDir)) {
      const { isAwaitingUpdate, version } = stored;
      if (isAwaitingUpdate !== true || version === undefined || isOlder(runningVersion, version)) {
        continue;
      }
      writeStoredReport(this.dataDir, { ...stored, isNews: true, isAwaitingUpdate: false });
    }
  }

  /** Sends what waits, one pass at a time. What fails goes on waiting. */
  async sendWaiting(): Promise<void> {
    this.sending ??= this.runSending().finally(() => (this.sending = undefined));
    await this.sending;
  }

  private async runSending(): Promise<void> {
    this.triedSendingAtMs = Date.now();
    for (const stored of listStoredReports(this.dataDir)) {
      if (stored.state !== "waiting" || stored.report === undefined) continue;
      try {
        await postReport(stored.ticket, stored.report);
      } catch (error) {
        process.stderr.write(`[airdustd] a report waits to be sent: ${String(error)}\n`);
        if (isReportRefused(error)) continue;
        return;
      }
      const { report: _report, ...sent } = stored;
      writeStoredReport(this.dataDir, { ...sent, state: "sent" });
      this.onChanged();
    }
  }

  private find(id: string): StoredReport {
    const stored = listStoredReports(this.dataDir).find((report) => report.id === id);
    if (stored === undefined) throw new Error("That report is not on this Mac any more");
    return stored;
  }

  private async lookForNews(gapMs: number): Promise<void> {
    if (Date.now() - this.askedNewsAtMs < gapMs) return;
    const open = listStoredReports(this.dataDir)
      .filter(({ state }) => state === "sent" || state === "started")
      .slice(0, MAX_FOLLOWED);
    if (open.length === 0) return;
    this.askedNewsAtMs = Date.now();
    const news = await fetchNews(open.map(({ ticket }) => ticket)).catch(() => undefined);
    for (const stored of open) {
      const latest = news?.[stored.ticket];
      if (latest === undefined || latest.state === stored.state) continue;
      const isNews = latest.state === "fixed" || latest.state === "closed";
      writeStoredReport(this.dataDir, { ...stored, ...latest, isNews });
    }
  }
}
