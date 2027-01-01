import { runRpcAndTell } from "../../workspace/workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "../../workspace/workspaceActions.ts";
import type { ReminderSummaryView } from "../../workspace/workspaceTypes.ts";

/** What Airdust keeps with a reminder itself, and the way to the reminder in its own app. */
export function createReminderActions(ctx: WorkspaceActionContext) {
  return {
    flagReminder: (id: string, isFlagged: boolean): Promise<boolean> =>
      runRpcAndTell(ctx, {
        method: "reminders.setFlagged",
        failure: "The flag could not be changed",
        params: { id, isFlagged },
      }),
    addReminderStep: (id: string, title: string): Promise<boolean> =>
      runRpcAndTell(ctx, {
        method: "reminders.addStep",
        failure: "The step could not be added",
        params: { id, title },
      }),
    tickReminderStep: (stepId: string, isDone: boolean): Promise<boolean> =>
      runRpcAndTell(ctx, {
        method: "reminders.setStepDone",
        failure: "The step could not be changed",
        params: { stepId, isDone },
      }),
    removeReminderStep: (stepId: string): void =>
      void runRpcAndTell(ctx, {
        method: "reminders.removeStep",
        failure: "The step could not be removed",
        params: { stepId },
      }),
    openInReminders: ({ id }: ReminderSummaryView): void =>
      void runRpcAndTell(ctx, {
        method: "reminders.open",
        failure: "Apple Reminders could not be opened",
        params: { id },
      }),
  };
}
