import { indent, lines } from "../adapters/mail/appleScriptText.ts";
import { messageIdForms } from "../adapters/mail/mailIdentity.ts";
import type { MailScriptRunner } from "../adapters/mail/mailScripting.ts";
import { runScriptWithMailOpen } from "../adapters/mail/openMail.ts";

const LIST_TIMEOUT_MS = 60_000;

const LIST_OUTBOX = lines(
  'tell application "Mail"',
  indent(1, [
    "set found to {}",
    "repeat with waiting in (get messages of outbox)",
    ...indent(1, ["set end of found to message id of waiting"]),
    "end repeat",
  ]),
  "end tell",
  "set AppleScript's text item delimiters to linefeed",
  "return found as text",
);

/**
 * Asks Mail which mails it still has to deliver, or returns nothing when it does not say. Mail
 * answers one script after the other, so an answer also means that it is done with every script
 * before this one.
 */
export async function readMailOutbox(
  runner: MailScriptRunner,
  isCurrent: () => boolean,
): Promise<ReadonlySet<string> | undefined> {
  const answer = await runScriptWithMailOpen(runner, LIST_OUTBOX, LIST_TIMEOUT_MS, isCurrent);
  if (!answer.ok) return undefined;
  const ids = answer.text.split(/[\r\n]+/).filter((id) => id.trim() !== "");
  return new Set(ids.map((id) => messageIdForms(id)[0]));
}
