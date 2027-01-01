import type { ReminderOriginView } from "@airdust/contracts";

import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import type { StageMailReplyInput } from "../../workspace/workspaceActions.ts";
import type { StageChatMessageInput } from "../../workspace/workspaceChatActions.ts";
import type { ContactSuggestionView, ReminderSummaryView } from "../../workspace/workspaceTypes.ts";
import type { ShownClock } from "./reminderLabels.ts";
import type { PersonCalendars } from "./useDayEvents.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** What a person can do with the small steps of a reminder. */
export interface ReminderStepActions {
  readonly onAddStep: (reminderId: string, title: string) => Promise<boolean>;
  readonly onTickStep: (stepId: string, isDone: boolean) => Promise<boolean>;
  readonly onRemoveStep: (stepId: string) => void;
  /** Resolves once everything changed so far is in what the workspace shows. */
  readonly whenCurrent: () => Promise<void>;
}

/** Sends an answer to the message of a reminder. `draftKey` names the box it is written in. */
export interface ReminderReplyActions {
  readonly allowSend: boolean;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly onEnableSend: () => void;
  readonly onSendChat: (input: StageChatMessageInput, draftKey: string) => Promise<boolean>;
  readonly onSendMail: (input: StageMailReplyInput, draftKey: string) => Promise<boolean>;
}

/** What the workspace offers for every reminder, wherever it is shown. */
export interface ReminderTools extends ReminderStepActions {
  readonly clock: ShownClock;
  /** Goes up whenever the workspace has loaded something newer. */
  readonly revision: number;
  readonly calendars: PersonCalendars;
  readonly replies: ReminderReplyActions;
  /** Whether this is the sample data, which cannot be changed. */
  readonly isSampleMode: boolean;
  readonly isChangeAllowed: boolean;
  readonly onAllowChanges: () => Promise<boolean>;
  readonly onRefresh: () => Promise<void>;
  readonly onFlag: (reminderId: string, isFlagged: boolean) => Promise<boolean>;
  readonly onOpenInReminders?: ((reminder: ReminderSummaryView) => void) | undefined;
  readonly onOpenOrigin: (origin: ReminderOriginView) => void;
}

function openReminderOrigin(ws: Workspace, origin: ReminderOriginView): void {
  const { source, targetId, channelId, threadParentId } = origin;
  if (source === "notes") {
    const noteId = targetId.replace(/^item-/, "");
    if (ws.libraryNotes.some((note) => note.id === noteId)) {
      ws.setOpenNoteId(noteId);
      ws.setSection("notes");
      return;
    }
    ws.navigateTo("inbox", targetId);
    return;
  }
  ws.navigateTo(source === "mail" ? "inbox" : "chats", targetId, channelId, threadParentId);
}

/** Everything a reminder on screen needs from the workspace. */
export function toReminderTools(ws: Workspace): ReminderTools {
  return {
    clock: { nowMs: ws.nowMs, useUtc: ws.snapshot?.mode === "local-fixtures" },
    revision: ws.revision,
    calendars: {
      accounts: ws.accounts,
      hiddenAccountIds: ws.calendarVisibility.hiddenAccountIds,
      visibleCals: ws.calendarVisibility.visibleCals,
      revision: ws.revision,
    },
    replies: {
      allowSend: ws.snapshot?.allowSend ?? false,
      contacts: ws.contacts,
      onEnableSend: () => void ws.setSafetyMode({ allowSend: true }),
      onSendChat: ws.stageChatMessage,
      onSendMail: ws.stageMailReply,
    },
    isSampleMode: ws.snapshot?.mode === "local-fixtures",
    isChangeAllowed: ws.snapshot?.allowReminderChanges === true,
    onAllowChanges: () => ws.setSafetyMode({ allowReminderChanges: true }),
    onRefresh: ws.refreshSnapshot,
    whenCurrent: ws.whenSnapshotCurrent,
    onFlag: ws.flagReminder,
    onOpenInReminders: ws.snapshot?.mode === "local-fixtures" ? undefined : ws.openInReminders,
    onAddStep: ws.addReminderStep,
    onTickStep: ws.tickReminderStep,
    onRemoveStep: ws.removeReminderStep,
    onOpenOrigin: (origin) => openReminderOrigin(ws, origin),
  };
}
