import { KnownFailure } from "@airdust/shared/app/knownFailure";

/** What to say while the daemon cannot be asked for a file. */
export const SERVICE_DOWN = "Airdust’s background service is not responding";
const NO_SPACE = "This Mac has no space left. Free some up and try again";
const NOT_ALLOWED =
  "Airdust may not save to Downloads. Allow it in System Settings, under Files & Folders";

/** Refused by macOS, until the person allows it in System Settings. */
export class SaveNotAllowed extends KnownFailure {}
const NOT_WRITABLE =
  "Your Mac account may not write to Downloads. Allow it in Finder, with Get Info on that folder";

const CONNECTION_LOST = new Set(["ECONNREFUSED", "ECONNRESET", "UND_ERR_SOCKET"]);
const DISK_FULL = new Set(["ENOSPC", "EDQUOT"]);

function readCode(error: unknown): string {
  if (!(error instanceof Error)) return "";
  const { code } = error as NodeJS.ErrnoException;
  return code ?? readCode(error.cause);
}

/** Tells a daemon that did not answer from any other failure to ask it for a file. */
export function readRequestFailure(error: unknown): unknown {
  return CONNECTION_LOST.has(readCode(error)) ? new KnownFailure(SERVICE_DOWN) : error;
}

/** Tells a file that stopped coming, or did not fit, from any other failure to write it. */
export function readTransferFailure(error: unknown): unknown {
  const code = readCode(error);
  if (CONNECTION_LOST.has(code)) {
    return new KnownFailure("The download stopped halfway. Try again");
  }
  return DISK_FULL.has(code) ? new KnownFailure(NO_SPACE) : error;
}

/** Tells what macOS or a full disk refuses from any other failure to save to Downloads. */
export function readSaveFailure(error: unknown): unknown {
  const code = readCode(error);
  if (code === "EPERM") return new SaveNotAllowed(NOT_ALLOWED);
  return code === "EACCES" ? new KnownFailure(NOT_WRITABLE) : readTransferFailure(error);
}
