import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { tell } from "../../../window/headerNotices.ts";
import { showFailure } from "../../../window/notices.ts";
import type { WorkspaceActionContext } from "../../../workspace/workspaceActions.ts";
import { type PreparedEmail, saveEmail, toEmailDraft } from "../../writing/drafts/savedDrafts.ts";

/** What to pass on: the message on screen, or the one search opened while that is still loading. */
interface ForwardedMessage {
  readonly inboxId: string;
  readonly itemId?: string | undefined;
  readonly openedItemId?: string | undefined;
}

/** Creates the action that opens a received mail in compose, ready to pass on. */
export function createForwardMailAction(
  ctx: Pick<WorkspaceActionContext, "openComposeUnlessBusy">,
) {
  return {
    forwardMail: async (message: ForwardedMessage): Promise<void> => {
      try {
        const { mail, missingFiles } = await callDaemonRpc<{
          readonly mail: PreparedEmail;
          readonly missingFiles: ReadonlyArray<string>;
        }>("mail.prepareForward", { ...message });
        const draft = toEmailDraft(mail);
        saveEmail(draft);
        ctx.openComposeUnlessBusy(draft);
        if (missingFiles.length > 0) {
          tell(`Not attached, Mail has not downloaded it: ${missingFiles.join(", ")}`);
        }
      } catch (err) {
        showFailure(err, "Could not forward this email");
      }
    },
  };
}
