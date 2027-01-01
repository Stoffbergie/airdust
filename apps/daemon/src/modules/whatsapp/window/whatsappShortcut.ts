// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { runMacTool, withOwnFolder } from "../../../mac/macTool.ts";
import { buildSendShortcut } from "./whatsappShortcutFile.ts";

const SHORTCUTS = "/usr/bin/shortcuts";
const SHORTCUT_NAME = "Airdust WhatsApp";
const LISTED_RE = /^(.*) \(([0-9A-Fa-f-]{36})\)$/;
const TOOL_TIMEOUT_MS = 30_000;
const SIGN_TIMEOUT_MS = 60_000;
/** The first time macOS asks whether the shortcut may send, and waits for the answer. */
const SEND_TIMEOUT_MS = 90_000;

let foundId: string | undefined;

/** Finds the shortcut that sends with WhatsApp, or nothing when it was not added yet. */
export async function findSendShortcut(): Promise<string | undefined> {
  const { output } = await runMacTool(SHORTCUTS, ["list", "--show-identifiers"], TOOL_TIMEOUT_MS);
  foundId = output
    .split("\n")
    .map((line) => LISTED_RE.exec(line.trim()))
    .find((listed) => listed?.[1] === SHORTCUT_NAME)?.[2];
  return foundId;
}

/** Whether the shortcut was there when it was last looked for. */
export function hasSendShortcut(): boolean {
  return foundId !== undefined;
}

/** A text, and the number or the id of WhatsApp it goes to. */
export interface WhatsAppLetter {
  readonly to: string;
  readonly text: string;
}

let offerFolder: string | undefined;

/** Shortcuts reads the file after it was opened, so there is one folder until Airdust quits. */
function findOfferFolder(): string {
  if (offerFolder !== undefined && NodeFS.existsSync(offerFolder)) return offerFolder;
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "airdust-shortcut-"));
  process.once("exit", () => NodeFS.rmSync(folder, { recursive: true, force: true }));
  offerFolder = folder;
  return folder;
}

let offer: Promise<void> | undefined;

/** Offers the shortcut once at a time, because two would write the same files. */
export function offerSendShortcut(): Promise<void> {
  offer ??= signAndOpenShortcut().finally(() => {
    offer = undefined;
  });
  return offer;
}

/** Signs the shortcut on this Mac and opens it, for the person to add it to theirs. */
async function signAndOpenShortcut(): Promise<void> {
  const folder = findOfferFolder();
  const draft = NodePath.join(folder, "draft.shortcut");
  const signed = NodePath.join(folder, `${SHORTCUT_NAME}.shortcut`);
  NodeFS.writeFileSync(draft, buildSendShortcut(), { mode: 0o600 });
  const steps = [
    ["/usr/bin/plutil", ["-convert", "binary1", draft]],
    [SHORTCUTS, ["sign", "--mode", "people-who-know-me", "--input", draft, "--output", signed]],
    ["/usr/bin/open", [signed]],
  ] as const;
  for (const [tool, args] of steps) {
    const { hasWorked } = await runMacTool(tool, args, SIGN_TIMEOUT_MS);
    if (!hasWorked) throw new Error("macOS could not make the shortcut. Try again.");
  }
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
