import type { FeedbackReportView } from "@airdust/contracts";

import { ActionButton } from "../../ui/controls/action-button.tsx";
import { openExternalLink } from "../../window/desktopHost.ts";
import { reportStillHappens, writeFeedback } from "./feedbackActions.ts";
import { FeedbackPanel } from "./FeedbackPanel.tsx";
import { useFeedback } from "./feedbackState.ts";
import { ReportList } from "./ReportList.tsx";

const RELEASES = "https://github.com/Stoffbergie/airdust/releases";

function isOlder(version: string, than: string): boolean {
  return version.localeCompare(than, "en", { numeric: true }) < 0;
}

/** Tells that a report is dealt with, and lets someone say that it is not. */
export function FeedbackNews(props: {
  readonly report: FeedbackReportView;
  readonly version: string;
}) {
  const { reports } = useFeedback();
  const { report } = props;
  const isFixed = report.state === "fixed";
  const needsUpdate = report.version !== undefined && isOlder(props.version, report.version);
  const title = report.version === undefined ? "It is fixed" : `Fixed in ${report.version}`;
  const usualNote = isFixed
    ? "What you reported should not happen any more."
    : "We read your report, and leave this as it is for now.";
  return (
    <FeedbackPanel
      title={isFixed ? title : "We looked at it"}
      buttons={
        <>
          <ActionButton tone="ghost" onClick={() => void writeFeedback()}>
            Write another
          </ActionButton>
          {!needsUpdate && (
            <ActionButton tone="ghost" onClick={() => void reportStillHappens(report.id)}>
              Still happens
            </ActionButton>
          )}
          {needsUpdate && (
            <ActionButton
              onClick={() => openExternalLink(`${RELEASES}/tag/v${report.version ?? ""}`)}
            >
              Update
            </ActionButton>
          )}
        </>
      }
    >
      <p className="leading-[21px]">{report.note ?? usualNote}</p>
      <ReportList reports={reports} />
    </FeedbackPanel>
  );
}
