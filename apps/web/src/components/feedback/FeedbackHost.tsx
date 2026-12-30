import { useEffect } from "react";

import { followDaemonRevisions } from "@airdust/client-runtime/daemonClient";
import type { FeedbackReportView } from "@airdust/contracts";

import {
  closeFeedback,
  refreshReports,
  takeBackFeedback,
  writeFeedback,
} from "../../lib/feedback/feedbackActions.ts";
import { useFeedback } from "../../lib/feedback/feedbackState.ts";
import { ActionButton } from "../ui/action-button.tsx";
import { OverlayShell } from "../ui/overlay-shell.tsx";
import { FeedbackForm } from "./FeedbackForm.tsx";
import { FeedbackNews } from "./FeedbackNews.tsx";
import { FeedbackPanel } from "./FeedbackPanel.tsx";
import { ReportList } from "./ReportList.tsx";
import { SentPage } from "./SentPage.tsx";

/** As often as the service asks how reports stand, for a window that stays in front all day. */
const LOOK_AGAIN_MS = 3 * 60 * 60_000;

function ThanksPage() {
  const { reports } = useFeedback();
  return (
    <FeedbackPanel
      title="Thank you"
      buttons={
        <ActionButton tone="soft" onClick={() => void writeFeedback()}>
          Write another
        </ActionButton>
      }
    >
      <p className="text-[13px] text-ink-muted">
        We have it. When it is fixed you will see it here.
      </p>
      <ReportList reports={reports} />
    </FeedbackPanel>
  );
}

function SendingPage() {
  return (
    <FeedbackPanel title="Sending" buttons={null}>
      <p className="text-[13px] text-ink-muted">You can close this. It goes on by itself.</p>
    </FeedbackPanel>
  );
}

function explainWaiting(report: FeedbackReportView, isOffline: boolean): string {
  if (report.isRefused === true) {
    return "This report could not be taken as it is. Take it back to change it or leave out a picture.";
  }
  return isOffline
    ? "You are offline. Your report is kept on this Mac and goes out by itself when you are back."
    : "We could not be reached just now. Your report is kept on this Mac and goes out by itself.";
}

function WaitingPage(props: { readonly report: FeedbackReportView; readonly isOffline: boolean }) {
  const { report } = props;
  const { isBusy } = useFeedback();
  useEffect(() => {
    let seen: number | undefined;
    return followDaemonRevisions((revision) => {
      if (revision === seen) return;
      seen = revision;
      void refreshReports(true);
    });
  }, []);
  return (
    <FeedbackPanel
      title="Feedback"
      buttons={
        <ActionButton
          tone="ghost"
          disabled={isBusy}
          onClick={() => void takeBackFeedback(report.id)}
        >
          Take it back
        </ActionButton>
      }
    >
      <p className="leading-[21px]">{explainWaiting(report, props.isOffline)}</p>
      <ReportList reports={[report]} />
    </FeedbackPanel>
  );
}

interface FeedbackHostProps {
  readonly isOffline: boolean;
  readonly version: string;
}

function CurrentPage(props: FeedbackHostProps) {
  const { page, trace, reports, shownId } = useFeedback();
  const shown = reports.find(({ id }) => id === shownId);
  if (page === "write") return <FeedbackForm />;
  if (page === "trace" && trace !== null) return <SentPage trace={trace} />;
  if (page === "sending") return <SendingPage />;
  if (page === "sent") return <ThanksPage />;
  if (shown === undefined) return null;
  if (page === "waiting") return <WaitingPage report={shown} isOffline={props.isOffline} />;
  return page === "news" ? <FeedbackNews report={shown} version={props.version} /> : null;
}

/** The feedback panel, and the look now and then at how earlier reports stand. */
export function FeedbackHost(props: FeedbackHostProps) {
  const { page, isOverDialog } = useFeedback();
  useEffect(() => {
    const look = () => void refreshReports(false);
    look();
    window.addEventListener("focus", look);
    const timer = window.setInterval(look, LOOK_AGAIN_MS);
    return () => {
      window.removeEventListener("focus", look);
      window.clearInterval(timer);
    };
  }, []);
  if (page === null) return null;
  if (!isOverDialog) return <CurrentPage {...props} />;
  return (
    <OverlayShell title="Feedback" widthClass="w-fit" onClose={closeFeedback}>
      <CurrentPage {...props} />
    </OverlayShell>
  );
}
