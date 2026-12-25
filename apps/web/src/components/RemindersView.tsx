import { CheckCircle2, Circle, Flag } from "lucide-react";

import { showPicked, useKeptScroll } from "../lib/useKeptScroll.ts";
import { SHOW_ALL, type RemindersPlace } from "../lib/useLibraryPlaces.ts";
import type { ReminderSummaryView } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { ReminderDetailPane } from "./ReminderDetailPane.tsx";

interface RemindersViewProps {
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly place: RemindersPlace;
  readonly onChangePlace: (patch: Partial<RemindersPlace>) => void;
  readonly selectedReminderId: string | null;
  readonly onSelectReminder: (id: string | null) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

/** Two-pane read-only Apple Reminders browser synced live from local macOS remindd stores. */
export function RemindersView(props: RemindersViewProps) {
  const { reminders, place, onChangePlace, selectedReminderId, onSelectReminder } = props;
  const { showCompleted } = place;
  const listRef = useKeptScroll("reminders");

  const lists = [SHOW_ALL, ...Array.from(new Set(reminders.map((r) => r.listName))).sort()];
  const listFilter = lists.includes(place.list) ? place.list : SHOW_ALL;
  const visible = reminders.filter((rem) => {
    if (!showCompleted && rem.completed && rem.id !== selectedReminderId) return false;
    if (listFilter !== SHOW_ALL && rem.listName !== listFilter) return false;
    return true;
  });
  const active = visible.find((r) => r.id === selectedReminderId) ?? visible[0];

  const toggleCompleted = () => {
    if (showCompleted && active?.completed) onSelectReminder(null);
    onChangePlace({ showCompleted: !showCompleted });
  };

  return (
    <>
      <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
        <ListHeaderBar
          title="Reminders"
          onOpenSearch={props.onOpenSearch}
          onOpenCompose={props.onOpenCompose}
        />
        <div className="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2">
          <div
            ref={showPicked}
            className="flex min-w-0 flex-1 flex-nowrap gap-1 overflow-x-auto pb-0.5"
          >
            {lists.map((name) => (
              <button
                key={name}
                type="button"
                aria-current={listFilter === name}
                onClick={() => onChangePlace({ list: name })}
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
            onClick={toggleCompleted}
            className="shrink-0 cursor-pointer text-[11.5px] font-medium text-ink-muted hover:text-ink"
          >
            {showCompleted ? "Hide completed" : "Show completed"}
          </button>
        </div>
        <div ref={listRef} className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2">
          {visible.length === 0 ? (
            <div className="px-3 py-4 text-[12.5px] text-ink-muted">No reminders to show.</div>
          ) : (
            visible.map((rem) => {
              const isSelected = active?.id === rem.id;
              return (
                <button
                  key={rem.id}
                  type="button"
                  data-row-id={rem.id}
                  aria-current={isSelected}
                  onClick={() => onSelectReminder(rem.id)}
                  className={`flex w-full shrink-0 cursor-pointer items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-left transition-colors [contain-intrinsic-size:auto_37.5px] [content-visibility:auto] ${
                    isSelected ? "bg-surface-selected" : "hover:bg-surface-hover"
                  }`}
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    {rem.completed ? (
                      <CheckCircle2 size={14} className="shrink-0 text-ink-muted" />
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
                        {[rem.listName, rem.sectionName, rem.dueLabel].filter(Boolean).join(" · ")}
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
