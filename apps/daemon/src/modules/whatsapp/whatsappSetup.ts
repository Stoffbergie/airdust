// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { WhatsAppSetupView } from "@airdust/contracts";

import { asRecord } from "../../formats/jsonValue.ts";
import { parsePlist } from "../../formats/plistFile.ts";
import { readProgram } from "../../mac/macApp.ts";
import { mayReadWhatsApp, readWhatsAppSession } from "./whatsappFolder.ts";
import { isWhatsAppOpen, WHATSAPP_BUNDLE_ID } from "./window/whatsappApp.ts";
import { hasWindowAccess } from "./window/whatsappWindow.ts";

const STORE_PAGE = "macappstore://apps.apple.com/app/id310633997";
const OPEN_TIMEOUT_MS = 20_000;

/** Whether this is the official app, as an older one and others go by the same name. */
function isWhatsAppIn(folder: string): boolean {
  const path = NodePath.join(folder, "WhatsApp.app", "Contents", "Info.plist");
  try {
    const { CFBundleIdentifier: id } = asRecord(parsePlist(NodeFS.readFileSync(path)));
    return id === WHATSAPP_BUNDLE_ID;
  } catch {
    return false;
  }
}

async function isInstalled(): Promise<boolean> {
  const folders = ["/Applications", NodePath.join(NodeOS.homedir(), "Applications")];
  return folders.some(isWhatsAppIn) || (await isWhatsAppOpen());
}

/** One that was only just linked may still be writing its first chats. */
function isLinked(): boolean {
  try {
    return readWhatsAppSession() !== undefined;
  } catch {
    return false;
  }
}

/** Looks which steps of setting WhatsApp up are done, without opening or asking anything. */
export async function readWhatsAppSetup(): Promise<WhatsAppSetupView> {
  const [isHere, mayUseWindow] = await Promise.all([isInstalled(), hasWindowAccess()]);
  return { isInstalled: isHere, mayRead: mayReadWhatsApp(), isLinked: isLinked(), mayUseWindow };
}

/** Opens the page of WhatsApp in the App Store, where the person gets it. */
export async function openWhatsAppInStore(): Promise<void> {
  const answer = await readProgram("/usr/bin/open", [STORE_PAGE], OPEN_TIMEOUT_MS);
  if (answer === undefined) throw new Error("The App Store did not open");
}
