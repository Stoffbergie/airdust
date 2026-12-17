// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Electron from "electron";

import type { DaemonEndpoint } from "./daemonProcess.ts";

const TEMP_ROOT_NAME = "Airdust Attachments";

const SAFE_OPEN_EXTENSIONS = new Set<string>([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".heic",
  ".tiff",
  ".tif",
  ".txt",
  ".csv",
  ".json",
  ".md",
  ".rtf",
  ".docx",
  ".xlsx",
  ".pptx",
  ".pages",
  ".numbers",
  ".key",
  ".mp3",
  ".wav",
  ".m4a",
  ".mp4",
  ".mov",
  ".ics",
  ".vcf",
]);

function attachmentTempRoot(): string {
  return NodePath.join(NodeOS.tmpdir(), TEMP_ROOT_NAME);
}

/** Clears stale previewed attachment copies created during prior app sessions. */
export function clearAttachmentTempDir(): void {
  try {
    NodeFS.rmSync(attachmentTempRoot(), { recursive: true, force: true });
  } catch {
    void 0;
  }
}

function truncateUtf8Bytes(input: string, maxBytes: number): string {
  let out = "";
  let used = 0;
  for (const ch of input) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (used + chBytes > maxBytes) break;
    out += ch;
    used += chBytes;
  }
  return out;
}

function sanitizeSafeBasename(raw: string): string {
  const base = NodePath.basename(raw.replace(/\\/g, "/"))
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/^\.+/, "")
    .trim();
  const safe = truncateUtf8Bytes(base, 180).trim();
  if (safe.length === 0 || safe === "." || safe === "..") {
    return "attachment";
  }
  return safe;
}

function isInsideDir(rootDir: string, candidatePath: string): boolean {
  const rootReal = NodeFS.realpathSync(rootDir);
  const candReal = NodeFS.realpathSync(candidatePath);
  return candReal === rootReal || candReal.startsWith(`${rootReal}${NodePath.sep}`);
}

function stampMacQuarantine(filePath: string): void {
  if (process.platform !== "darwin") return;
  try {
    const tsHex = Math.floor(Date.now() / 1000).toString(16);
    NodeChildProcess.execFileSync(
      "/usr/bin/xattr",
      ["-w", "com.apple.quarantine", `0081;${tsHex};Airdust;`, filePath],
      { stdio: "ignore", timeout: 1500 },
    );
  } catch {
    void 0;
  }
}

async function fetchDaemonAttachment(
  daemon: DaemonEndpoint,
  itemId: string,
  partId: string,
): Promise<{ readonly filename: string; readonly bytes: Buffer } | undefined> {
  const url = `http://127.0.0.1:${String(daemon.port)}/api/attachments/${encodeURIComponent(itemId)}/${encodeURIComponent(partId)}`;
  const res = await fetch(url, {
    method: "GET",
    headers: { "x-airdust-ui-token": daemon.uiToken },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return undefined;
  const rawName = res.headers.get("x-airdust-filename") ?? "attachment";
  let decodedName = rawName;
  try {
    decodedName = decodeURIComponent(rawName);
  } catch {
    decodedName = rawName;
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  return { filename: sanitizeSafeBasename(decodedName), bytes };
}

function writeExclusiveTempFile(filename: string, bytes: Buffer): string {
  const root = attachmentTempRoot();
  NodeFS.mkdirSync(root, { recursive: true, mode: 0o700 });
  NodeFS.chmodSync(root, 0o700);
  const subDir = NodePath.join(root, NodeCrypto.randomBytes(8).toString("hex"));
  NodeFS.mkdirSync(subDir, { recursive: true, mode: 0o700 });
  const target = NodePath.join(subDir, filename);
  NodeFS.writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
  if (!isInsideDir(root, target)) {
    NodeFS.rmSync(target, { force: true });
    throw new Error("Attachment path escaped temp directory");
  }
  stampMacQuarantine(target);
  return target;
}

function writeUniqueDownloadFile(
  filename: string,
  bytes: Buffer,
): {
  readonly savedPath: string;
  readonly savedName: string;
} {
  const downloadsDir = Electron.app.getPath("downloads");
  const ext = NodePath.extname(filename);
  const stem = ext.length > 0 ? filename.slice(0, -ext.length) : filename;
  for (let attempt = 1; attempt <= 99; attempt += 1) {
    const candidateName = attempt === 1 ? filename : `${stem} ${String(attempt)}${ext}`;
    const candidatePath = NodePath.join(downloadsDir, candidateName);
    try {
      NodeFS.writeFileSync(candidatePath, bytes, { flag: "wx", mode: 0o644 });
      if (!isInsideDir(downloadsDir, candidatePath)) {
        NodeFS.rmSync(candidatePath, { force: true });
        throw new Error("Download path escaped Downloads directory");
      }
      stampMacQuarantine(candidatePath);
      return { savedPath: candidatePath, savedName: candidateName };
    } catch (err) {
      const code = (err as { readonly code?: string }).code;
      if (code === "EEXIST") continue;
      throw err;
    }
  }
  throw new Error("Could not allocate a unique filename in Downloads");
}

function parseAttachmentArgs(raw: unknown): {
  readonly itemId: string;
  readonly partId: string;
  readonly mode?: "quickLook" | "open" | undefined;
} | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj["itemId"] !== "string" || typeof obj["partId"] !== "string") return null;
  if (obj["itemId"].length === 0 || obj["partId"].length === 0) return null;
  const mode = obj["mode"] === "quickLook" || obj["mode"] === "open" ? obj["mode"] : undefined;
  return { itemId: obj["itemId"], partId: obj["partId"], mode };
}

/** Registers attachment Quick Look, safe Open, and Save-to-Downloads IPC handlers. */
export function registerAttachmentIpcHandlers(args: {
  readonly getDaemon: () => DaemonEndpoint | null;
  readonly getWindow: () => Electron.BrowserWindow | null;
}): void {
  Electron.ipcMain.handle("airdust:open-attachment", async (_event, raw: unknown) => {
    try {
      const parsed = parseAttachmentArgs(raw);
      const daemon = args.getDaemon();
      if (parsed === null || daemon === null) return { ok: false, error: "Unavailable" };
      const fetched = await fetchDaemonAttachment(daemon, parsed.itemId, parsed.partId);
      if (fetched === undefined) return { ok: false, error: "Attachment not downloaded yet" };
      const filePath = writeExclusiveTempFile(fetched.filename, fetched.bytes);
      const win = args.getWindow();
      const ext = NodePath.extname(fetched.filename).toLowerCase();
      const canOpenDirect = parsed.mode === "open" && SAFE_OPEN_EXTENSIONS.has(ext);
      if (canOpenDirect) {
        const openErr = await Electron.shell.openPath(filePath);
        return openErr.length === 0
          ? { ok: true, filename: fetched.filename, action: "opened" as const }
          : { ok: false, error: openErr };
      }
      if (win !== null && !win.isDestroyed() && process.platform === "darwin") {
        win.previewFile(filePath, fetched.filename);
        return { ok: true, filename: fetched.filename, action: "quickLook" as const };
      }
      Electron.shell.showItemInFolder(filePath);
      return { ok: true, filename: fetched.filename, action: "revealed" as const };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Could not open attachment",
      };
    }
  });

  Electron.ipcMain.handle("airdust:save-attachment", async (_event, raw: unknown) => {
    try {
      const parsed = parseAttachmentArgs(raw);
      const daemon = args.getDaemon();
      if (parsed === null || daemon === null) return { ok: false, error: "Unavailable" };
      const fetched = await fetchDaemonAttachment(daemon, parsed.itemId, parsed.partId);
      if (fetched === undefined) return { ok: false, error: "Attachment not downloaded yet" };
      const saved = writeUniqueDownloadFile(fetched.filename, fetched.bytes);
      Electron.shell.showItemInFolder(saved.savedPath);
      return { ok: true, filename: saved.savedName };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Could not save attachment",
      };
    }
  });
}
