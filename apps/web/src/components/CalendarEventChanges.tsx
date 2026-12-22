import type { CalendarEventItem } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";

/** What the reader asked to do with the open event. */
export type EventChangeRequest = "delete" | "save-to-calendar" | "edit";

interface CalendarEventChangesProps {
  readonly event: CalendarEventItem;
  readonly canWrite: boolean;
  readonly request: EventChangeRequest | null;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly onRequest: (request: EventChangeRequest | null) => void;
  readonly onAllowWriteback: () => Promise<boolean>;
  readonly onDelete: () => Promise<boolean>;
  readonly onDiscardKeptEdit: () => Promise<boolean>;
  readonly onSaveToCalendar: () => Promise<boolean>;
  readonly onDone: () => void;
}

const PANEL_CLASS =
  "mt-3.5 flex flex-col items-start gap-2.5 rounded-[9px] border border-hairline-strong bg-surface-subtle px-3 py-2.5 text-[12.5px] leading-[18px] text-ink-secondary";

/** The step between asking for a change to an event and making it. */
export function CalendarEventChanges(props: CalendarEventChangesProps) {
  const { event, request, busy } = props;

  const run = async (change: () => Promise<boolean>, finish?: () => void) => {
    props.onBusy(true);
    try {
      if (await change()) finish?.();
    } finally {
      props.onBusy(false);
    }
  };

  if (request !== null && !props.canWrite) {
    return (
      <div className={PANEL_CLASS}>
        <span>
          Airdust may not change Apple Calendar yet. Allowing it turns on “Update Mail, Calendar &
          chat apps”, which also updates Apple Mail and marks chats read in Teams and Slack.
        </span>
        <div className="inline-flex gap-1.5">
          <ActionButton
            tone="primary"
            size="sm"
            disabled={busy}
            onClick={() => void run(props.onAllowWriteback)}
          >
            Allow changes
          </ActionButton>
          <ActionButton tone="secondary" size="sm" onClick={() => props.onRequest(null)}>
            Not now
          </ActionButton>
        </div>
      </div>
    );
  }
  if (request === "delete") {
    return (
      <div className="mt-3.5 flex items-center justify-between gap-2 rounded-[9px] border border-danger/30 bg-danger-soft px-3 py-2.5 text-[12.5px]">
        <span className="font-medium text-danger">
          {event.isRecurring ? "Delete only this one? The others stay." : "Delete this event?"}
        </span>
        <div className="inline-flex shrink-0 gap-1.5">
          <ActionButton
            tone="secondary"
            size="sm"
            disabled={busy}
            onClick={() => props.onRequest(null)}
          >
            Keep
          </ActionButton>
          <ActionButton
            tone="danger"
            size="sm"
            disabled={busy}
            onClick={() => void run(props.onDelete, props.onDone)}
          >
            Delete
          </ActionButton>
        </div>
      </div>
    );
  }
  if (!event.onlyInAirdust) return null;
  if (!event.canEdit) {
    return (
      <div className={PANEL_CLASS}>
        <span>Your change to this event is only in Airdust. Apple Calendar does not allow it.</span>
        <ActionButton
          tone="secondary"
          size="sm"
          disabled={busy}
          onClick={() => void run(props.onDiscardKeptEdit)}
        >
          Discard my change
        </ActionButton>
      </div>
    );
  }
  return (
    <div className={PANEL_CLASS}>
      <span>What you see here is only in Airdust, not in Apple Calendar.</span>
      <ActionButton
        tone="secondary"
        size="sm"
        disabled={busy}
        onClick={() => {
          if (props.canWrite) void run(props.onSaveToCalendar, props.onDone);
          else props.onRequest("save-to-calendar");
        }}
      >
        Save to Apple Calendar
      </ActionButton>
    </div>
  );
}
