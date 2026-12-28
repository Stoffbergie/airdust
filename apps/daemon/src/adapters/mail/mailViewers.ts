import { indent, lines } from "./appleScriptText.ts";
import { readMailProcess } from "./mailProcess.ts";
import type { MailScriptRunner } from "./mailScripting.ts";

const MINIMISE_TIMEOUT_MS = 10_000;

const MINIMISE_VIEWERS = lines(
  'tell application "Mail"',
  indent(1, [
    "repeat with viewerIndex from 1 to (count of message viewers)",
    ...indent(1, [
      "set viewerWindow to window of message viewer viewerIndex",
      "if not (miniaturized of viewerWindow) then set miniaturized of viewerWindow to true",
    ]),
    "end repeat",
  ]),
  "end tell",
);

/** Drafts that are being written have windows too, which are not among the message viewers. */
const MINIMISE_WINDOWS = lines(
  'tell application "Mail"',
  indent(1, [
    "repeat with mailWindow in windows",
    ...indent(1, [
      "if (miniaturizable of mailWindow) and not (miniaturized of mailWindow) then set miniaturized of mailWindow to true",
    ]),
    "end repeat",
  ]),
  "end tell",
);

/**
 * Mail comes into sight when it sends while hidden, unless its windows are in the Dock. A Mail that
 * was shown in the meantime keeps its windows, and so does one whose mail no longer goes out.
 */
export async function keepMailOutOfSight(
  runner: MailScriptRunner,
  isStillSending: () => boolean,
): Promise<void> {
  const { isQuiet, isHidden } = await readMailProcess();
  if (!isQuiet && !isHidden) return;
  const isOutOfSight = async () => {
    const mail = await readMailProcess();
    return isStillSending() && (mail.isQuiet || mail.isHidden);
  };
  const source = isQuiet ? MINIMISE_VIEWERS : MINIMISE_WINDOWS;
  await runner.runAppleScript(source, MINIMISE_TIMEOUT_MS, isOutOfSight);
}
