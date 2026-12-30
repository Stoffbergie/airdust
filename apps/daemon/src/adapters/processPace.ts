import { readProgram } from "./mail/mailProcess.ts";

const PROGRAM_TIMEOUT_MS = 5000;

/**
 * Lets a program work on the efficiency cores while nobody looks at it, or on all of them again.
 * Returns whether macOS did so.
 */
export async function setBackgroundPace(pid: number, isBackground: boolean): Promise<boolean> {
  const args = [isBackground ? "-b" : "-B", "-p", String(pid)];
  const answer = await readProgram("/usr/sbin/taskpolicy", args, PROGRAM_TIMEOUT_MS);
  return answer !== undefined;
}
