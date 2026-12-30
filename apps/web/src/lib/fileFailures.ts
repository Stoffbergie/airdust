import { toast } from "@ui-sdk/react/toast";

import type { AttachmentView } from "@airdust/contracts";
import { readFailure } from "@airdust/shared/knownFailure";

import type { DesktopAttachmentResult } from "./desktopHost.ts";
import { hasFailureReason, openLinkInstead } from "./fileTransfers.ts";
import { describeFailure, showFailureNotice } from "./notices.ts";

/**
 * Says why a file was not opened or saved, or opens it where it was shared from instead. A file
 * whose place `showsReason` only needs this for what Airdust did not foresee.
 */
export function handleFileResult(
  shown: {
    readonly itemId: string;
    readonly file: Pick<AttachmentView, "id" | "webUrl">;
    readonly showsReason?: boolean;
  },
  result: DesktopAttachmentResult,
  fallback: string,
): void {
  const { itemId, file, showsReason = false } = shown;
  const noticeId = `file-${itemId}-${file.id}`;
  if (!result.ok && result.isCancelled === true) return;
  toast.dismiss(noticeId);
  if (result.ok || openLinkInstead(file, result)) return;
  if (showsReason && hasFailureReason({ itemId, partId: file.id })) return;
  const notice = describeFailure(readFailure(result, fallback), fallback);
  showFailureNotice({ ...notice, settings: result.settings }, noticeId);
}
