import type { AttachmentView } from "@airdust/contracts";
import { readFailure } from "@airdust/shared/knownFailure";

import type { DesktopAttachmentResult } from "./desktopHost.ts";
import { openLinkInstead } from "./fileTransfers.ts";
import { showFailure } from "./notices.ts";

/** Says why a file was not opened or saved, or opens it where it was shared from instead. */
export function handleFileResult(
  file: Pick<AttachmentView, "webUrl">,
  result: DesktopAttachmentResult,
  fallback: string,
): void {
  if (result.ok || result.isCancelled === true || openLinkInstead(file, result)) return;
  showFailure(readFailure(result, fallback), fallback);
}
