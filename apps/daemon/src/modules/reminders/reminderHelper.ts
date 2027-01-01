import { resolveCalendarHelperPath } from "../../mac/calendarHelperPath.ts";
import { runMacHelper } from "../../mac/macHelper.ts";

const WRITE_TIMEOUT_MS = 15_000;
/** MacOS keeps its question open until the person answers it. */
const ASK_TIMEOUT_MS = 120_000;

/** What is asked of Apple Reminders for one reminder, named by its title to be sure of it. */
export interface ReminderChange {
  readonly reminderId: string;
  readonly expectedTitle: string;
  readonly isCompleted?: boolean | undefined;
  readonly dueMs?: number | undefined;
}

export interface NewReminder {
  readonly title: string;
  readonly notes?: string | undefined;
  readonly dueMs?: number | undefined;
}

export interface ReminderHelperResult {
  readonly ok: boolean;
  readonly error?: string | undefined;
  readonly reminderId?: string | undefined;
}

/** Changes or deletes one reminder through the signed EventKit helper. Never asks for access. */
export function writeReminder(
  op: "update" | "delete",
  change: ReminderChange,
): Promise<ReminderHelperResult> {
  return runMacHelper<ReminderHelperResult>(resolveCalendarHelperPath(), {
    flag: `--reminder-${op}`,
    payload: change,
    timeoutMs: WRITE_TIMEOUT_MS,
  });
}

/** Reads whether macOS lets Airdust change reminders. Never brings up its question. */
export function readReminderAccess(): Promise<ReminderHelperResult> {
  return runMacHelper<ReminderHelperResult>(resolveCalendarHelperPath(), {
    flag: "--reminder-access",
    payload: {},
    timeoutMs: WRITE_TIMEOUT_MS,
  });
}

/** Adds a reminder to the list Apple Reminders uses for new ones. */
export function createReminder(reminder: NewReminder): Promise<ReminderHelperResult> {
  return runMacHelper<ReminderHelperResult>(resolveCalendarHelperPath(), {
    flag: "--reminder-create",
    payload: reminder,
    timeoutMs: WRITE_TIMEOUT_MS,
  });
}

/** Lets macOS ask the person whether Airdust may use Reminders. Only call it when they ask to. */
export function askForReminderAccess(): Promise<ReminderHelperResult> {
  return runMacHelper<ReminderHelperResult>(resolveCalendarHelperPath(), {
    flag: "--reminder-ask",
    payload: {},
    timeoutMs: ASK_TIMEOUT_MS,
  });
}
