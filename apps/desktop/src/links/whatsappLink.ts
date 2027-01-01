// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Electron from "electron";

/**
 * Deletes what an earlier version kept to send through WhatsApp Web, for somebody who linked it.
 * The phone drops the link by itself once it was not used for a month.
 */
export async function forgetWhatsAppLink(): Promise<void> {
  const kept = ["whatsapp-page-linked", NodePath.join("Partitions", "whatsapp-web")];
  const folder = Electron.app.getPath("userData");
  await Promise.allSettled(
    kept.map((name) => NodeFSP.rm(NodePath.join(folder, name), { recursive: true, force: true })),
  );
}
