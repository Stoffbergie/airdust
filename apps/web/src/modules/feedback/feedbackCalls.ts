import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  FeedbackReport,
  FeedbackReportView,
  FeedbackTrace,
  TraceWindow,
} from "@airdust/contracts";

import { readLook } from "../settings/look.ts";
import { holdWindowSteps, listWindowSteps, releaseWindowSteps } from "./windowTrace.ts";

function describeWindow(): TraceWindow {
  const app = document.querySelector<HTMLElement>(".airdust-window");
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    section: app?.dataset["section"] ?? "none",
    theme: readLook().theme,
    isDark: document.documentElement.dataset["appearance"] === "dark",
  };
}

/** Puts together what Airdust did, exactly as it would be sent now. */
export function prepareTrace(): Promise<FeedbackTrace> {
  const seen = { window: describeWindow(), steps: listWindowSteps() };
  return callDaemonRpc<FeedbackTrace>("feedback.prepare", seen);
}

export function holdSteps(): void {
  holdWindowSteps();
  void callDaemonRpc("feedback.hold").catch(() => undefined);
}

export function releaseSteps(): void {
  releaseWindowSteps();
  void callDaemonRpc("feedback.release").catch(() => undefined);
}

export async function sendReport(report: FeedbackReport): Promise<FeedbackReportView> {
  const kept = await callDaemonRpc<FeedbackReportView>("feedback.send", { report });
  releaseWindowSteps();
  return kept;
}

export function listReports(isLooking: boolean): Promise<ReadonlyArray<FeedbackReportView>> {
  return callDaemonRpc("feedback.list", { isLooking });
}

export function takeReportBack(id: string): Promise<FeedbackReport> {
  return callDaemonRpc<FeedbackReport>("feedback.takeBack", { id });
}

export async function reopenReport(id: string): Promise<void> {
  await callDaemonRpc("feedback.reopen", { id, trace: await prepareTrace() });
}

export function markReportSeen(id: string): Promise<unknown> {
  return callDaemonRpc("feedback.markSeen", { id });
}
