import { useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { showFailure } from "./notices.ts";
import { offerReminderAccess } from "./reminderAccess.ts";
import type { ReminderTools } from "./reminderTools.ts";

/** Makes reminders without a time. Words that were not added go back to where they were typed. */
export function useNewTask(tools: ReminderTools) {
  const [words, setWords] = useState("");
  const [adding, setAdding] = useState<ReadonlyArray<string>>([]);

  const create = async (title: string, isAllowed: boolean): Promise<boolean> => {
    if (!isAllowed) return false;
    const { id } = await callDaemonRpc<{ readonly id?: string }>("reminders.create", { title });
    if (id !== undefined) await tools.onRefresh();
    return id !== undefined;
  };
  const add = async (title: string, isAllowed = tools.isChangeAllowed): Promise<void> => {
    if (title === "" || adding.includes(title)) return;
    setWords((typed) => (typed.trim() === title ? "" : typed));
    setAdding((titles) => [...titles, title]);
    const giveBack = () => setWords((typed) => (typed === "" ? title : typed));
    try {
      if (!(await create(title, isAllowed))) {
        giveBack();
        offerReminderAccess(`Allow Airdust to add “${title}” to Apple Reminders?`, {
          isAllowed,
          onAllowChanges: tools.onAllowChanges,
          retry: () => add(title, true),
        });
      }
    } catch (err) {
      giveBack();
      showFailure(err, "The reminder could not be added");
    }
    setAdding((titles) => titles.filter((other) => other !== title));
  };
  return { words, setWords, adding, add: () => void add(words.trim()) };
}
