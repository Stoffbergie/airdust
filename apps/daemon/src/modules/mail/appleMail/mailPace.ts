import { setBackgroundPace } from "../../../mac/macApp.ts";
import { readMailProcess } from "./mailProcess.ts";

let hurriedTasks = 0;

/** Leaves a Mail alone that sends again or was shown since, also when that happens meanwhile. */
async function slowDownQuietMail(pid: number): Promise<void> {
  const mayBeSlow = async () => {
    const mail = await readMailProcess();
    return hurriedTasks === 0 && mail.isQuiet && mail.pid === pid;
  };
  if (!(await mayBeSlow())) return;
  await setBackgroundPace(pid, true);
  if (!(await mayBeSlow())) await setBackgroundPace(pid, false);
}

/**
 * Lets a quiet Mail work on all cores while it does something that a person waits for. It works on
 * the efficiency cores otherwise, where making a mail ready takes three times as long.
 */
export async function runWithFastMail<Result>(run: () => Promise<Result>): Promise<Result> {
  const { pid, isQuiet } = await readMailProcess();
  if (pid === undefined || !isQuiet) return run();
  hurriedTasks += 1;
  try {
    await setBackgroundPace(pid, false);
    return await run();
  } finally {
    hurriedTasks -= 1;
    void slowDownQuietMail(pid);
  }
}
