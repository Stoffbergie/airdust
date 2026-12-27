import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { type PreparedEmail, saveEmail, toEmailDraft } from "./savedDrafts.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";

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
          toast(`Not attached, Mail has not downloaded it: ${missingFiles.join(", ")}`);
        }
      } catch (err) {
        toastRpcError(err, "Could not forward this email");
      }
    },
  };
}
