import type { MacAppModule } from "../appModule.ts";
import { listReminddFiles } from "./reminddReader.ts";
import { refreshInboxRowOfReminder } from "./reminderInboxSync.ts";
import { applyReminderSettings, isReminderListIncluded } from "./reminderLists.ts";
import { REMINDER_RPC_HANDLERS } from "./reminderRpcHandlers.ts";
import { startReminderWriteback } from "./reminderWriteback.ts";
import { syncChangedReminders, syncRemindersFromDisk } from "./syncReminders.ts";

export const remindersModule: MacAppModule = {
  id: "reminders",
  listDatabases: () => listReminddFiles(),
  syncChanged: syncChangedReminders,
  syncSamples: (store, { remindersDir }) => syncRemindersFromDisk(store, remindersDir, true),
  rpcHandlers: REMINDER_RPC_HANDLERS,
  folders: {
    isIncluded: ({ name, key }, { reminders }, isFixture) =>
      isReminderListIncluded(name, reminders, isFixture, key),
    applySettings: applyReminderSettings,
  },
  startWriting: startReminderWriteback,
  refreshInboxRow: refreshInboxRowOfReminder,
};
