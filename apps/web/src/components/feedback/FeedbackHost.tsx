import { useEffect } from "react";

import { followDaemonRevisions } from "@airdust/client-runtime/daemonClient";

import { refreshReports, takeBackFeedback } from "../../lib/feedback/feedbackActions.ts";
import { changeFeedback, useFeedback } from "../../lib/feedback/feedbackState.ts";
import { ActionButton } from "../ui/action-button.tsx";
import { FeedbackForm } from "./FeedbackForm.tsx";
import { FeedbackNews } from "./FeedbackNews.tsx";
import { FeedbackPanel } from "./FeedbackPanel.tsx";
import { ReportList } from "./ReportList.tsx";
import { SentPage } from "./SentPage.tsx";

function ThanksPage() {
  const { reports } = useFeedback();
  return (
    <FeedbackPanel
      title="Thank you"
      buttons={
        <ActionButton tone="soft" onClick={() => changeFeedback({ page: "write" })}>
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

function WaitingPage({ isOffline }: { readonly isOffline: boolean }) {
  const { reports, isBusy } = useFeedback();
  useEffect(() => followDaemonRevisions(() => void refreshReports(true)), []);
  return (
    <FeedbackPanel
      title="Feedback"
      buttons={
        <ActionButton tone="ghost" disabled={isBusy} onClick={() => void takeBackFeedback()}>
          Take it back
        </ActionButton>
      }
    >
      <p className="leading-[21px]">
        {isOffline
          ? "You are offline. Your report is kept on this Mac and goes out by itself when you are back."
          : "We could not be reached just now. Your report is kept on this Mac and goes out by itself."}
      </p>
      <ReportList reports={reports.filter(({ state }) => state === "waiting")} />
    </FeedbackPanel>
  );
}

/** The feedback panel, and the look now and then at how earlier reports stand. */
export function FeedbackHost(props: { readonly isOffline: boolean; readonly version: string }) {
  const { page, trace, reports } = useFeedback();
  useEffect(() => {
    const look = () => void refreshReports(false);
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, []);
  if (page === "write") return <FeedbackForm />;
  if (page === "trace" && trace !== null) return <SentPage trace={trace} />;
  if (page === "sending") return <SendingPage />;
  if (page === "sent") return <ThanksPage />;
  if (page === "waiting") return <WaitingPage isOffline={props.isOffline} />;
  const news = reports.find(({ state }) => state === "fixed" || state === "closed");
  if (page !== "news" || news === undefined) return null;
  return (
    <FeedbackNews report={reports.find(({ isNews }) => isNews) ?? news} version={props.version} />
  );
}
