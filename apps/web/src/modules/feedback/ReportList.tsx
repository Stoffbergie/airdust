// @effect-diagnostics globalDate:off
import { useState } from "react";

import type { FeedbackReportView } from "@airdust/contracts";

const MAX_SHOWN = 5;
const JUST_NOW_MS = 5 * 60_000;

function describeState(report: FeedbackReportView, nowMs: number): string {
  if (report.isRefused === true) return "Not taken";
  if (report.state === "waiting") return "Waiting to send";
  if (report.state === "started") return "Being fixed";
  if (report.state === "fixed") return "Fixed";
  if (report.state === "closed") return "Looked at";
  if (nowMs - report.createdAt < JUST_NOW_MS) return "Just now";
  return new Date(report.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
}

/** What someone reported before, and where it stands. */
export function ReportList(props: { readonly reports: ReadonlyArray<FeedbackReportView> }) {
  const [nowMs] = useState(() => Date.now());
  if (props.reports.length === 0) return null;
  return (
    <ul aria-label="Your reports" className="flex flex-col gap-2 pt-1 text-[13.5px]">
      {props.reports.slice(0, MAX_SHOWN).map((report) => (
        <li
          key={report.id}
          className={`flex items-baseline justify-between gap-4 ${report.state === "fixed" ? "font-semibold text-ink" : "text-ink-secondary"}`}
        >
          <span className="min-w-0 truncate">{report.title}</span>
          <span
            className={`flex-none text-[12.5px] ${report.state === "fixed" ? "" : "text-ink-muted"}`}
          >
            {describeState(report, nowMs)}
          </span>
        </li>
      ))}
    </ul>
  );
}
