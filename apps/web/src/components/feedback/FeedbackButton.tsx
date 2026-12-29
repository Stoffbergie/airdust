import { Megaphone } from "lucide-react";

import { closeFeedback, openFeedback } from "../../lib/feedback/feedbackActions.ts";
import { useFeedback } from "../../lib/feedback/feedbackState.ts";
import { IconTooltip } from "../ui/icon-tooltip.tsx";

const ACTIVE_CLASS = "airdust-sidebar-active text-[var(--sidebar-ink-active)]";

/** Opens the panel to tell what is wrong or could be better. A dot says a report has news. */
export function FeedbackButton({ isWide = false }: { readonly isWide?: boolean }) {
  const { page, isOpening, reports } = useFeedback();
  const isOpen = page !== null || isOpening;
  const hasNews = reports.some((report) => report.isNews);
  const label = hasNews ? "Feedback, there is news about your report" : "Feedback";
  const dot = hasNews && (
    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
  );
  const button = {
    type: "button",
    "data-feedback": true,
    "data-fold": "feedback",
    "aria-label": label,
    "aria-expanded": page !== null,
    onClick: () => (page === null ? openFeedback() : closeFeedback()),
  } as const;
  if (isWide) {
    return (
      <button
        {...button}
        className={`airdust-sidebar-item flex h-[31px] w-full cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13.5px] font-medium tracking-[-0.01em] hover:bg-[var(--sidebar-hover)] ${isOpen ? ACTIVE_CLASS : "text-[var(--sidebar-ink)]"}`}
      >
        <span className="inline-flex items-center gap-2.5">
          <Megaphone size={15.5} strokeWidth={1.75} aria-hidden="true" />
          <span className="airdust-fold-in">Feedback</span>
        </span>
        {dot}
      </button>
    );
  }
  return (
    <IconTooltip label="Feedback" side="right" disabled={isOpen}>
      <button
        {...button}
        className={`airdust-press airdust-sidebar-item relative inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] hover:text-[var(--sidebar-ink-active)] ${isOpen ? ACTIVE_CLASS : "text-[var(--sidebar-muted)]"}`}
      >
        <Megaphone size={15} strokeWidth={1.85} aria-hidden="true" />
        {hasNews && <span className="absolute top-1 right-1 flex">{dot}</span>}
      </button>
    </IconTooltip>
  );
}
