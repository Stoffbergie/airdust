import { AlarmClock } from "lucide-react";

import { readListNames } from "../lib/reminderRows.ts";
import { toReminderTools } from "../lib/reminderTools.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import type { InboxItem, ReminderSummaryView } from "../lib/workspaceTypes.ts";
import { InboxReminderPane } from "./InboxReminderPane.tsx";
import { InboxTriageButtons } from "./InboxTriageButtons.tsx";
import { RemindersView } from "./RemindersView.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** A reminder opened where something else has the list: from its inbox row, or from search. */
export type OpenedReminder =
  | { readonly inboxItem: InboxItem }
  | { readonly reminder: ReminderSummaryView };

/** Says until when a reminder is snoozed, with only an icon in a narrow top bar. */
function SnoozedUntil({ time }: { readonly time: string }) {
  const label = `Snoozed until ${time}`;
  return (
    <>
      <span
        title={label}
        className="min-w-0 truncate text-[12.5px] text-ink-muted tabular-nums @max-[640px]:hidden"
      >
        {label}
      </span>
      <span className="inline-flex shrink-0 text-ink-muted @min-[640px]:hidden">
        <IconTooltip label={label}>
          <AlarmClock size={16} strokeWidth={1.7} role="img" aria-label={label} />
        </IconTooltip>
      </span>
    </>
  );
}

function OpenedReminderPane({
  ws,
  opened,
}: {
  readonly ws: Workspace;
  readonly opened: OpenedReminder;
}) {
  const tools = toReminderTools(ws);
  const hasLists = readListNames(ws.reminders).length > 1;
  const readList = ({ listName }: ReminderSummaryView) => (hasLists ? listName : undefined);
  if ("reminder" in opened) {
    const { reminder } = opened;
    return <InboxReminderPane reminder={reminder} listName={readList(reminder)} tools={tools} />;
  }
  const { inboxItem } = opened;
  const reminderId = inboxItem.id.replace(/^rem-/, "");
  const reminder = ws.reminders.find(({ id }) => id === reminderId);
  if (reminder === undefined) return <main className="airdust-sheet-canvas" />;
  return (
    <InboxReminderPane
      reminder={reminder}
      listName={readList(reminder)}
      tools={tools}
      triage={
        <>
          {inboxItem.triageState === "snoozed" && (
            <SnoozedUntil time={`${inboxItem.group}, ${inboxItem.time}`} />
          )}
          <InboxTriageButtons
            item={inboxItem}
            onSettle={ws.settleItem}
            onRestoreToInbox={ws.restoreToInbox}
            onOpenSnooze={() => {
              ws.setSnoozeTargetId(inboxItem.id);
              ws.setActiveModal("snooze");
            }}
          />
        </>
      }
    />
  );
}

/** The reminders of the workspace, or only one of them where something else has the list. */
export function RemindersSection({
  ws,
  only,
}: {
  readonly ws: Workspace;
  readonly only?: OpenedReminder | undefined;
}) {
  if (only !== undefined) return <OpenedReminderPane ws={ws} opened={only} />;
  return (
    <RemindersView
      reminders={ws.reminders}
      tools={toReminderTools(ws)}
      place={ws.remindersPlace}
      onChangePlace={ws.changeRemindersPlace}
      selectedReminderId={ws.selectedReminderId}
      onSelectReminder={ws.setSelectedReminderId}
      areShortcutsOff={ws.activeModal !== null || ws.setupStep !== null}
      onOpenSearch={() => ws.setActiveModal("command-palette")}
      onOpenCompose={() => ws.setActiveModal("compose")}
    />
  );
}
