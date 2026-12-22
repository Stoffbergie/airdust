import { CheckCircle2, Circle, Flag } from "lucide-react";

import type { ReminderSummaryView } from "../lib/workspaceTypes.ts";

/** Reads one reminder with its list, section, due date, tags and notes. */
export function ReminderDetailPane({
  reminder,
}: {
  readonly reminder: ReminderSummaryView | undefined;
}) {
  if (reminder === undefined) {
    return (
      <main className="airdust-sheet-canvas flex min-w-0 flex-col items-center justify-center px-8 text-center">
        <CheckCircle2 size={24} className="text-ink-muted" />
        <div className="mt-2 text-[14px] font-semibold text-ink">Select a reminder</div>
        <p className="mt-1 max-w-[36ch] text-[12.5px] text-ink-muted">
          Apple Reminders indexed read-only on this Mac appear here and in global search.
        </p>
      </main>
    );
  }
  const place = ["Apple Reminders", reminder.listName, reminder.sectionName].filter(Boolean);
  const facts = [
    reminder.completed ? "Completed" : undefined,
    reminder.dueLabel,
    ...reminder.tags.map((tag) => `#${tag}`),
  ].filter(Boolean);
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-[700px] px-10 py-8">
        <div className="text-[12px] font-medium text-ink-muted">{place.join(" · ")}</div>
        <div className="mt-2 flex items-start gap-2.5">
          {reminder.completed ? (
            <CheckCircle2 size={20} className="mt-1 shrink-0 text-ink-muted" />
          ) : (
            <Circle size={20} className="mt-1 shrink-0 text-ink-muted" />
          )}
          <h1 className="text-[22px] leading-7 font-[650] tracking-[-0.02em] [overflow-wrap:anywhere] text-ink">
            {reminder.title}
          </h1>
          {reminder.flagged && (
            <Flag
              size={14}
              aria-label="Flagged"
              className="mt-[7px] shrink-0 fill-flag text-flag"
            />
          )}
        </div>
        {facts.length > 0 && (
          <div className="mt-3 text-[13px] text-ink-secondary tabular-nums">
            {facts.join(" · ")}
          </div>
        )}
        {reminder.notes.length > 0 && (
          <div className="mt-5 max-w-[68ch] text-[14.5px] leading-[1.65] [overflow-wrap:anywhere] whitespace-pre-wrap text-ink-secondary">
            {reminder.notes}
          </div>
        )}
      </div>
    </main>
  );
}
