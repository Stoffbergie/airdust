// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

import { isInsideDir, sanitizeSafeBasename } from "./attachmentDownload.ts";

function writeUniqueDownloadPdf(filename: string, bytes: Buffer): void {
  const downloadsDir = Electron.app.getPath("downloads");
  const ext = NodePath.extname(filename);
  const stem = ext.length > 0 ? filename.slice(0, -ext.length) : filename;
  for (let attempt = 1; attempt <= 99; attempt += 1) {
    const savedName = attempt === 1 ? filename : `${stem} ${String(attempt)}${ext}`;
    const savedPath = NodePath.join(downloadsDir, savedName);
    try {
      NodeFS.writeFileSync(savedPath, bytes, { flag: "wx", mode: 0o600 });
    } catch (err) {
      if ((err as { readonly code?: string }).code === "EEXIST") continue;
      throw err;
    }
    if (!isInsideDir(downloadsDir, savedPath)) {
      NodeFS.rmSync(savedPath, { force: true });
      throw new Error("Download path escaped Downloads directory");
    }
    return;
  }
  throw new Error("Could not allocate a unique filename in Downloads");
}

/** Lets the window save what it shows for printing as a PDF in Downloads. */
export function registerPagePdfIpcHandler(): void {
  Electron.ipcMain.handle("airdust:save-page-as-pdf", async (event, name: unknown) => {
    if (typeof name !== "string") return false;
    const pdf = await event.sender.printToPDF({ pageSize: "A4", printBackground: true });
    writeUniqueDownloadPdf(`${sanitizeSafeBasename(name.replaceAll(/[/\\]/g, "-"))}.pdf`, pdf);
    return true;
  });
}
