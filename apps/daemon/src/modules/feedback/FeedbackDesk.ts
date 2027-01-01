// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeCrypto from "node:crypto";

import type { FeedbackReport, FeedbackReportView, FeedbackTrace } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import {
  listStoredReports,
  removeStoredReport,
  type StoredReport,
  writeStoredReport,
} from "./reportFiles.ts";
import { isReportRefused, ReportServer } from "./reportServer.ts";

/** A report nobody looks at is asked about a few times a day, and only when a window is used. */
const NEWS_GAP_MS = 3 * 60 * 60_000;
const NEWS_GAP_WHILE_LOOKING_MS = 60_000;
const SEND_AGAIN_MS = 60_000;
/** Only while a report waits, and beside every return to the window. */
const SEND_LATER_MS = 5 * 60_000;
/** How many reports the server tells about at once. */
const MAX_ASKED = 20;
const MAX_TITLE_LETTERS = 70;

function writeTitle(text: string): string {
  const [line = ""] = text.trim().split(/\r?\n/, 1);
  const sentence = /^.*?[\p{L}\p{N}].*?(?=[.!?](\s|$)|$)/u.exec(line)?.[0] ?? line;
  if (sentence.length <= MAX_TITLE_LETTERS) return sentence;
  return `${sentence.slice(0, MAX_TITLE_LETTERS - 1).trimEnd()}…`;
}

function isOlder(version: string, than: string): boolean {
  return version.localeCompare(than, "en", { numeric: true }) < 0;
}

function viewReport(stored: StoredReport): FeedbackReportView {
  const { id, title, createdAt, state, isRefused, version, note, isNews } = stored;
  return { id, title, createdAt, state, isRefused, version, note, isNews };
}

/** Keeps the reports of this Mac, sends them once there is a connection and asks how they stand. */
export class FeedbackDesk {
  private readonly dataDir: string;
  private readonly server: ReportServer;
  private readonly isOffline: () => boolean;
  private readonly onChanged: () => void;
  private isStopped = false;
  private laterTimer: ReturnType<typeof setTimeout> | undefined;
  private askedNewsAtMs = 0;
  private triedSendingAtMs = 0;
  private sending: Promise<void> | undefined;

  constructor(options: {
    readonly dataDir: string;
    /** Whether this is someone's own Airdust, and not one with made-up data. */
    readonly isLive: boolean;
    /** Also true while someone chose to stay offline. */
    readonly isOffline: () => boolean;
    readonly onChanged: () => void;
  }) {
    this.dataDir = options.dataDir;
    this.server = new ReportServer(options.isLive);
    this.isOffline = options.isOffline;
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
      throw new KnownFailure("That report was already sent");
    }
    removeStoredReport(this.dataDir, stored);
    return stored.report;
  }

  async reopen(id: string, trace: FeedbackTrace): Promise<FeedbackReportView> {
    const stored = this.find(id);
    if (this.isOffline())
      throw new KnownFailure("Airdust is offline. Try again when you are back.");
    await this.server.sayStillHappens(stored.ticket, trace);
    const { version: _version, note: _note, ...rest } = stored;
    const reopened: StoredReport = { ...rest, state: "sent", isNews: false };
    writeStoredReport(this.dataDir, reopened);
    return viewReport(reopened);
  }

  markSeen(id: string, runningVersion: string): void {
    const stored = this.find(id);
    const isAwaitingUpdate =
      stored.version !== undefined && isOlder(runningVersion, stored.version);
    writeStoredReport(this.dataDir, { ...stored, isNews: false, isAwaitingUpdate });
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

  /** Sends what waits while nobody is looking. */
  sendInBackground(): void {
    this.sendWaiting().catch((error: unknown) => {
      process.stderr.write(`[airdustd] could not send reports: ${String(error)}\n`);
    });
  }

  /** The service ends now. What still waits goes out after the next start. */
  stop(): void {
    this.isStopped = true;
    clearTimeout(this.laterTimer);
    this.server.stop();
  }

  private canConnect(): boolean {
    return this.server.isKnown && !this.isStopped && !this.isOffline();
  }

  private sendLater(): void {
    if (!this.canConnect()) return;
    clearTimeout(this.laterTimer);
    this.laterTimer = setTimeout(() => this.sendInBackground(), SEND_LATER_MS);
    this.laterTimer.unref();
  }

  private async runSending(): Promise<void> {
    this.triedSendingAtMs = Date.now();
    for (const stored of listStoredReports(this.dataDir)) {
      if (!this.canConnect()) return;
      if (stored.state !== "waiting" || stored.isRefused === true) continue;
      if (stored.report === undefined) continue;
      try {
        await this.server.send(stored.ticket, stored.report);
      } catch (error) {
        process.stderr.write(`[airdustd] a report waits to be sent: ${String(error)}\n`);
        if (isReportRefused(error)) {
          writeStoredReport(this.dataDir, { ...stored, isRefused: true });
          this.onChanged();
          continue;
        }
        this.sendLater();
        return;
      }
      const { report: _report, ...sent } = stored;
      writeStoredReport(this.dataDir, { ...sent, state: "sent" });
      this.onChanged();
    }
  }

  private find(id: string): StoredReport {
    const stored = listStoredReports(this.dataDir).find((report) => report.id === id);
    if (stored === undefined) throw new KnownFailure("That report is not on this Mac any more");
    return stored;
  }

  private async lookForNews(gapMs: number): Promise<void> {
    if (!this.canConnect() || Date.now() - this.askedNewsAtMs < gapMs) return;
    const open = listStoredReports(this.dataDir).filter(
      ({ state }) => state === "sent" || state === "started",
    );
    if (open.length === 0) return;
    this.askedNewsAtMs = Date.now();
    for (let first = 0; first < open.length; first += MAX_ASKED) {
      const hasAnswered = await this.askAbout(open.slice(first, first + MAX_ASKED));
      if (!hasAnswered || !this.canConnect()) return;
    }
  }

  private async askAbout(open: ReadonlyArray<StoredReport>): Promise<boolean> {
    const news = await this.server
      .fetchNews(open.map(({ ticket }) => ticket))
      .catch(() => undefined);
    if (news === undefined || this.isStopped) return false;
    for (const stored of open) {
      const latest = news[stored.ticket];
      if (latest === undefined || latest.state === stored.state) continue;
      const isNews = latest.state === "fixed" || latest.state === "closed";
      writeStoredReport(this.dataDir, { ...stored, ...latest, isNews });
    }
    return true;
  }
}
