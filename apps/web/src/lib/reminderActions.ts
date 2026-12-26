import { runRpcWithToast } from "./workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";
import type { ReminderSummaryView } from "./workspaceTypes.ts";

/** What Airdust keeps with a reminder itself, and the way to the reminder in its own app. */
export function createReminderActions(ctx: WorkspaceActionContext) {
  return {
    flagReminder: (id: string, isFlagged: boolean): Promise<boolean> =>
      runRpcWithToast(ctx, { method: "reminders.setFlagged", params: { id, isFlagged } }),
    addReminderStep: (id: string, title: string): Promise<boolean> =>
      runRpcWithToast(ctx, { method: "reminders.addStep", params: { id, title } }),
    tickReminderStep: (stepId: string, isDone: boolean): Promise<boolean> =>
      runRpcWithToast(ctx, { method: "reminders.setStepDone", params: { stepId, isDone } }),
    removeReminderStep: (stepId: string): void =>
      void runRpcWithToast(ctx, { method: "reminders.removeStep", params: { stepId } }),
    openInReminders: ({ id }: ReminderSummaryView): void =>
      void runRpcWithToast(ctx, { method: "reminders.open", params: { id } }),
  };
}
