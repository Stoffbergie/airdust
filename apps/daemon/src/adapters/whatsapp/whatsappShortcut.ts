// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { runMacTool, withOwnFolder } from "./macTool.ts";

const SHORTCUTS = "/usr/bin/shortcuts";
const SHORTCUT_NAME = "Airdust WhatsApp";
const LISTED_RE = /^(.*) \(([0-9A-Fa-f-]{36})\)$/;
const TOOL_TIMEOUT_MS = 30_000;
/** The first time macOS asks whether the shortcut may send, and waits for the answer. */
const SEND_TIMEOUT_MS = 90_000;

/** Finds the shortcut that sends with WhatsApp, or nothing when it was not added yet. */
export async function findSendShortcut(): Promise<string | undefined> {
  const { output } = await runMacTool(SHORTCUTS, ["list", "--show-identifiers"], TOOL_TIMEOUT_MS);
  return output
    .split("\n")
    .map((line) => LISTED_RE.exec(line.trim()))
    .find((listed) => listed?.[1] === SHORTCUT_NAME)?.[2];
}

/** A text, and the number or the id of WhatsApp it goes to. */
export interface WhatsAppLetter {
  readonly to: string;
  readonly text: string;
}

/**
 * Has WhatsApp send a text to a person or group, named by the id WhatsApp has for them, and tells
 * whether that went well. Asks when everything is ready whether it may start.
 */
export function runSendShortcut(
  shortcutId: string,
  letter: WhatsAppLetter,
  mayStart: () => boolean,
): Promise<boolean> {
  return withOwnFolder(async (folder) => {
    const input = NodePath.join(folder, "message.json");
    NodeFS.writeFileSync(input, JSON.stringify(letter), { mode: 0o600 });
    if (!mayStart()) return false;
    const run = ["run", shortcutId, "--input-path", input];
    return (await runMacTool(SHORTCUTS, run, SEND_TIMEOUT_MS)).hasWorked;
  });
}
