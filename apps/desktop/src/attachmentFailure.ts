import { KnownFailure } from "@airdust/shared/knownFailure";

/** What to say while the daemon cannot be asked for a file. */
export const SERVICE_DOWN = "Airdust’s background service is not responding";
const NO_SPACE = "This Mac has no space left. Free some up and try again";
const NOT_ALLOWED =
  "Airdust may not save to Downloads. Allow it in System Settings, under Privacy & Security, Files & Folders";

const KNOWN_BY_CODE = new Map([
  ["ENOSPC", NO_SPACE],
  ["EDQUOT", NO_SPACE],
  ["EPERM", NOT_ALLOWED],
  ["EACCES", NOT_ALLOWED],
  ["ECONNREFUSED", SERVICE_DOWN],
  ["ECONNRESET", SERVICE_DOWN],
]);

function readCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const { code } = error as NodeJS.ErrnoException;
  return code ?? readCode(error.cause);
}

/** Tells what is known to go wrong on a Mac while a file is fetched or saved from the rest. */
export function readAttachmentFailure(error: unknown): unknown {
  const known = KNOWN_BY_CODE.get(readCode(error) ?? "");
  return known === undefined ? error : new KnownFailure(known, { cause: error });
}
