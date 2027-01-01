import { useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { tell } from "../../window/headerNotices.ts";
import { showFailure } from "../../window/notices.ts";
import { offerReminderAccess } from "./reminderAccess.ts";
import type { ReminderTools } from "./reminderTools.ts";

/** A task that is not in Apple Reminders yet. */
type UnaddedState = "adding" | "refused";

/** Makes reminders without a time. One that was not added stays, to be tried again. */
export function useNewTask(tools: ReminderTools) {
  const [words, setWords] = useState("");
  const [states] = useState(() => new Map<string, UnaddedState>());
  const [unadded, setUnadded] = useState<ReadonlyArray<readonly [string, UnaddedState]>>([]);
  const mark = (title: string, state: UnaddedState | undefined) => {
    if (state === undefined) states.delete(title);
    else states.set(title, state);
    setUnadded([...states]);
  };

  const create = async (title: string): Promise<boolean> => {
    const { id } = await callDaemonRpc<{ readonly id?: string }>("reminders.create", { title });
    if (id !== undefined) await tools.onRefresh();
    return id !== undefined;
  };
  const add = async (title: string, isAllowed = tools.isChangeAllowed): Promise<void> => {
    if (title === "" || states.get(title) === "adding") return;
    mark(title, "adding");
    try {
      if (isAllowed && (await create(title))) {
        mark(title, undefined);
        return;
      }
      mark(title, "refused");
      offerReminderAccess(`Allow Airdust to add “${title}” to Apple Reminders?`, {
        isAllowed,
        onAllowChanges: tools.onAllowChanges,
        retry: addRefused,
      });
    } catch (err) {
      mark(title, "refused");
      showFailure(err, "The reminder could not be added");
    }
  };
  const addRefused = async (): Promise<void> => {
    const refused = [...states].filter(([, state]) => state === "refused");
    await Promise.all(refused.map(([title]) => add(title, true)));
  };

  return {
    words,
    setWords,
    unadded,
    onAdd: () => {
      if (tools.isSampleMode) {
        tell("Sample mode cannot change Apple Reminders.");
        return;
      }
      setWords("");
      void add(words.trim());
    },
    onRetry: (title: string) => void add(title),
  };
}
