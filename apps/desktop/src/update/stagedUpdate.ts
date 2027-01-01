// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import * as Electron from "electron";
import * as OriginalFS from "original-fs";

import { downloadUpdate } from "./updateDownload.ts";
import type { Release } from "./updateFeed.ts";
import { applyUpdatePack } from "./updatePack.ts";

const runFile = NodeUtil.promisify(NodeChildProcess.execFile);
const OUR_SIGNATURE =
  '=anchor apple generic and identifier "dev.stoff.airdust" and certificate leaf[subject.OU] = "8HFP39249L"';

export function installedAppPath(): string {
  return NodePath.resolve(Electron.app.getPath("exe"), "../../..");
}

function updatesDir(): string {
  return NodePath.join(Electron.app.getPath("userData"), "updates");
}

/** Where a checked update waits for the restart. */
export function stagedAppPath(version: string): string {
  return NodePath.join(updatesDir(), version, "Airdust.app");
}

function imagePath(version: string): string {
  return NodePath.join(updatesDir(), `${version}.dmg`);
}

export function isPartlyDownloaded(version: string): boolean {
  return OriginalFS.existsSync(imagePath(version));
}

/** Refuses an app that is not ours, that macOS would not open, or that has another version. */
export async function checkOurApp(app: string, version: string): Promise<void> {
  await runFile("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
  await runFile("/usr/bin/codesign", ["--verify", "-R", OUR_SIGNATURE, app]);
  await runFile("/usr/sbin/spctl", ["--assess", "--type", "execute", app]);
  const { stdout } = await runFile("/usr/bin/plutil", [
    "-extract",
    "CFBundleShortVersionString",
    "raw",
    NodePath.join(app, "Contents/Info.plist"),
  ]);
  if (stdout.trim() !== version) throw new Error(`The update is ${stdout.trim()}, not ${version}.`);
}

async function copyAppFromImage(image: string, app: string): Promise<void> {
  const mount = await OriginalFS.promises.mkdtemp(
    NodePath.join(NodeOS.tmpdir(), "airdust-update-"),
  );
  const attach = ["attach", "-quiet", "-nobrowse", "-readonly", "-mountpoint", mount, image];
  try {
    await runFile("/usr/bin/hdiutil", attach);
    try {
      await runFile("/usr/bin/ditto", [NodePath.join(mount, "Airdust.app"), app]);
    } finally {
      await runFile("/usr/bin/hdiutil", ["detach", "-quiet", "-force", mount]);
    }
  } finally {
    await OriginalFS.promises.rmdir(mount);
  }
}

async function removeOtherUpdates(version: string): Promise<void> {
  const names = await OriginalFS.promises.readdir(updatesDir());
  const others = names.filter((name) => name !== version && name !== `${version}.dmg`);
  await Promise.all(
    others.map((name) =>
      OriginalFS.promises.rm(NodePath.join(updatesDir(), name), { recursive: true, force: true }),
    ),
  );
}

/** Forgets a prepared update that is no longer whole, so the next check prepares it again. */
export async function removeStagedUpdate(version: string): Promise<void> {
  await OriginalFS.promises.rm(NodePath.dirname(stagedAppPath(version)), {
    recursive: true,
    force: true,
  });
}

/** Most updates change a few megabytes, and then only those are downloaded. */
async function makeAppFromPack(url: string, folder: string, app: string): Promise<void> {
  const pack = NodePath.join(folder, "update.pack");
  await downloadUpdate(url, pack);
  await applyUpdatePack(OriginalFS.promises, { pack, oldApp: installedAppPath(), newApp: app });
}

/** Without a pack that fits this version, the whole app is downloaded. */
async function tryPack(release: Release, folder: string, app: string): Promise<boolean> {
  const pack = release.packs.find(({ from }) => from === Electron.app.getVersion());
  if (pack === undefined) return false;
  try {
    await makeAppFromPack(pack.url, folder, app);
    await checkOurApp(app, release.version);
    return true;
  } catch (error) {
    process.stderr.write(`the small update did not fit: ${String(error)}\n`);
    await OriginalFS.promises.rm(app, { recursive: true, force: true });
    return false;
  }
}

async function makeAppFromImage(release: Release, app: string): Promise<void> {
  const image = imagePath(release.version);
  await downloadUpdate(release.image, image);
  try {
    await copyAppFromImage(image, app);
    await checkOurApp(app, release.version);
  } finally {
    await OriginalFS.promises.rm(image, { force: true });
  }
}

/** Has the release ready for a restart: downloaded, checked and in a folder of its own. */
export async function stageRelease(release: Release): Promise<void> {
  const app = stagedAppPath(release.version);
  if (OriginalFS.existsSync(app)) {
    try {
      return await checkOurApp(app, release.version);
    } catch {
      await removeStagedUpdate(release.version);
    }
  }
  await OriginalFS.promises.mkdir(updatesDir(), { recursive: true, mode: 0o700 });
  await removeOtherUpdates(release.version);
  const folder = NodePath.join(updatesDir(), "unchecked");
  const unchecked = NodePath.join(folder, "Airdust.app");
  await OriginalFS.promises.mkdir(folder, { mode: 0o700 });
  try {
    if (!(await tryPack(release, folder, unchecked))) await makeAppFromImage(release, unchecked);
    await OriginalFS.promises.mkdir(NodePath.dirname(app), { recursive: true });
    await OriginalFS.promises.rename(unchecked, app);
  } finally {
    await OriginalFS.promises.rm(folder, { recursive: true, force: true });
  }
}
