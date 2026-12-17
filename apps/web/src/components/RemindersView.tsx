// @effect-diagnostics globalDate:off
import { CheckCircle2, Circle, Flag, Tag } from "lucide-react";
import { useState } from "react";

import type { ReminderSummaryView } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";

interface RemindersViewProps {
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

function formatDueDate(rem: ReminderSummaryView): string | undefined {
  if (rem.dueAt !== undefined) {
    const d = new Date(rem.dueAt);
    return d.toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return rem.dueLabel;
}

function ReminderDetailPane({ reminder }: { readonly reminder: ReminderSummaryView | undefined }) {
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
  const dueText = formatDueDate(reminder);
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-[700px] px-10 py-8">
        <div className="flex flex-wrap items-center gap-2 text-[12px] font-medium text-ink-muted">
          <span>Apple Reminders</span>
          <span>·</span>
          <span>{reminder.listName}</span>
          {reminder.sectionName !== undefined && (
            <>
              <span>·</span>
              <span>{reminder.sectionName}</span>
            </>
          )}
        </div>
        <div className="mt-2 flex items-start gap-2.5">
          {reminder.completed ? (
            <CheckCircle2 size={20} className="mt-1 shrink-0 text-ok" />
          ) : (
            <Circle size={20} className="mt-1 shrink-0 text-ink-muted" />
          )}
          <h1 className="text-[22px] leading-7 font-[650] tracking-[-0.02em] text-ink">
            {reminder.title}
          </h1>
        </div>
        <div className="mt-5 flex flex-wrap gap-2 text-[12.5px] text-ink-secondary">
          <span className="rounded-[7px] border border-hairline bg-surface-subtle px-2.5 py-1">
            {reminder.completed ? "Completed" : "Open"}
          </span>
          {dueText !== undefined && (
            <span className="rounded-[7px] border border-hairline bg-surface-subtle px-2.5 py-1 tabular-nums">
              Due {dueText}
            </span>
          )}
          {reminder.flagged && (
            <span className="inline-flex items-center gap-1 rounded-[7px] border border-hairline bg-surface-subtle px-2.5 py-1 text-flag">
              <Flag size={12} className="fill-flag" />
              Flagged
            </span>
          )}
          {reminder.tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded-[7px] border border-hairline bg-surface-subtle px-2.5 py-1"
            >
              <Tag size={11.5} className="text-ink-muted" />
              {tag}
            </span>
          ))}
        </div>
      </div>
    </main>
  );
}

/** Two-pane read-only Apple Reminders browser synced live from local macOS remindd stores. */
export function RemindersView({ reminders, onOpenSearch, onOpenCompose }: RemindersViewProps) {
  const [listFilter, setListFilter] = useState<string>("All");
  const [showCompleted, setShowCompleted] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const lists = ["All", ...Array.from(new Set(reminders.map((r) => r.listName))).sort()];
  const visible = reminders.filter((rem) => {
    if (!showCompleted && rem.completed) return false;
    if (listFilter !== "All" && rem.listName !== listFilter) return false;
    return true;
  });
  const active = visible.find((r) => r.id === selectedId) ?? visible[0];

  return (
    <>
      <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
        <ListHeaderBar
          title="Reminders"
          onOpenSearch={onOpenSearch}
          onOpenCompose={onOpenCompose}
        />
        <div className="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2">
          <div className="flex min-w-0 flex-1 flex-nowrap gap-1 overflow-x-auto pb-0.5">
            {lists.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setListFilter(name)}
                className={`shrink-0 cursor-pointer rounded-[6px] px-2 py-0.5 text-[11.5px] font-medium ${
                  listFilter === name
                    ? "bg-surface-selected text-ink"
                    : "text-ink-muted hover:bg-surface-hover hover:text-ink"
                }`}
              >
                {name}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowCompleted((prev) => !prev)}
            className="shrink-0 cursor-pointer text-[11.5px] font-medium text-ink-muted hover:text-ink"
          >
            {showCompleted ? "Hide completed" : "Show completed"}
          </button>
        </div>
        <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2">
          {visible.length === 0 ? (
            <div className="px-3 py-4 text-[12.5px] text-ink-muted">No reminders to show.</div>
          ) : (
            visible.map((rem) => {
              const isSelected = active?.id === rem.id;
              return (
                <button
                  key={rem.id}
                  type="button"
                  onClick={() => setSelectedId(rem.id)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-left transition-colors ${
                    isSelected ? "bg-surface-selected" : "hover:bg-surface-hover"
                  }`}
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    {rem.completed ? (
                      <CheckCircle2 size={14} className="shrink-0 text-ok" />
                    ) : (
                      <Circle size={14} className="shrink-0 text-ink-muted" />
                    )}
                    <span className="min-w-0">
                      <span
                        className={`block truncate text-[13.5px] ${
                          rem.completed ? "text-ink-muted line-through" : "font-medium text-ink"
                        }`}
                      >
                        {rem.title}
                      </span>
                      <span className="block truncate text-[11.5px] text-ink-muted">
                        {rem.listName}
                        {rem.dueLabel !== undefined ? ` · ${rem.dueLabel}` : ""}
                      </span>
                    </span>
                  </span>
                  {rem.flagged && <Flag size={11} className="shrink-0 fill-flag text-flag" />}
                </button>
              );
            })
          )}
        </div>
      </section>
      <ReminderDetailPane reminder={active} />
    </>
  );
}
