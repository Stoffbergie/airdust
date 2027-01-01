import { readProgram } from "../../../mac/macApp.ts";
import { indent, lines } from "./appleScriptText.ts";
import { readMailProcess } from "./mailProcess.ts";
import type { MailScriptRunner } from "./mailScripting.ts";

const ASK_TIMEOUT_MS = 5000;
const WINDOWS_TIMEOUT_MS = 10_000;

const PERMISSION_SOURCE = String.raw`
ObjC.import("Foundation");
ObjC.bindFunction("AEDeterminePermissionToAutomateTarget", ["int", ["void *", "unsigned int", "unsigned int", "bool"]]);
function run() {
  const mail = $.NSAppleEventDescriptor.descriptorWithBundleIdentifier("com.apple.mail");
  const anyEvent = 0x2a2a2a2a;
  return String($.AEDeterminePermissionToAutomateTarget(mail.aeDesc, anyEvent, anyEvent, false));
}
`;

const CLOSE_VIEWERS = lines(
  'tell application "Mail"',
  indent(1, [
    "repeat with viewerIndex from (count of message viewers) to 1 by -1",
    ...indent(1, ["close window of message viewer viewerIndex"]),
    "end repeat",
  ]),
  "end tell",
);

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

/** Whether macOS lets Airdust control Mail already. Finding out never makes macOS ask. */
async function mayControlMail(): Promise<boolean> {
  const args = ["-l", "JavaScript", "-e", PERMISSION_SOURCE];
  return (await readProgram("/usr/bin/osascript", args, ASK_TIMEOUT_MS))?.trim() === "0";
}

/**
 * Closes the mail lists of a quiet Mail, which take most of its memory. Mail keeps fetching. Says
 * whether that worked.
 */
export async function closeQuietViewers(
  runner: MailScriptRunner,
  isStillQuiet: () => boolean,
): Promise<boolean> {
  if (!(await mayControlMail())) return false;
  return (await runner.runAppleScript(CLOSE_VIEWERS, WINDOWS_TIMEOUT_MS, isStillQuiet)).ok;
}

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
  await runner.runAppleScript(source, WINDOWS_TIMEOUT_MS, isOutOfSight);
}
