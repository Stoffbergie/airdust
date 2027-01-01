// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";

import * as Electron from "electron";
import * as OriginalFS from "original-fs";

const runFile = NodeUtil.promisify(NodeChildProcess.execFile);
/** Also what a server answers when there is nothing left to download, so the next try starts over. */
const CURL_HTTP_ERROR = 22;

/** Goes on where an earlier download stopped, as closing the window ends this app. */
export async function downloadUpdate(url: string, file: string): Promise<void> {
  const args = ["-fsSL", "--proto", "=https", "--proto-redir", "=https", "--retry", "3"];
  const giveUpWhenStalled = [
    "--connect-timeout",
    "30",
    "--speed-limit",
    "1000",
    "--speed-time",
    "60",
  ];
  const download = runFile("/usr/bin/curl", [
    ...args,
    ...giveUpWhenStalled,
    "--user-agent",
    "Airdust",
    "-C",
    "-",
    "-o",
    file,
    url,
  ]);
  const stop = () => download.child.kill();
  Electron.app.once("will-quit", stop);
  try {
    await download;
  } catch (error) {
    const isRefused = (error as { readonly code?: unknown }).code === CURL_HTTP_ERROR;
    if (isRefused) await OriginalFS.promises.rm(file, { force: true });
    throw error;
  } finally {
    Electron.app.off("will-quit", stop);
  }
}
