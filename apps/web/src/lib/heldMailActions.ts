import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { type CancelledMail, restoreCancelledMail } from "./savedDrafts.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";

const SEND_FAILURES: Record<string, string> = {
  mail_not_running: "Mail could not be opened.",
  automation_denied:
    "Airdust is not allowed to control Mail. Allow it in System Settings under Privacy & Security, Automation.",
  sender_rejected_by_mail: "Mail cannot send from this address.",
  rejected_by_mail: "Mail refused this message.",
  sent_not_readable: "Airdust could not look in Sent.",
  "error:account_disabled": "This account is turned off in Airdust.",
  "error:attachments_unsupported": "Airdust cannot send attachments yet.",
};

export const MAY_HAVE_BEEN_SENT =
  "This may have been sent already. Look in Sent before sending it again.";

/** Says in plain words why a mail did not go out, or what to check first. */
export function describeHeldMail(state: string | undefined, reason?: string): string | undefined {
  const known = SEND_FAILURES[reason ?? ""];
  if (state === "uncertain") {
    return known === undefined ? MAY_HAVE_BEEN_SENT : `${known} ${MAY_HAVE_BEEN_SENT}`;
  }
  if (state !== "failed") return undefined;
  if (known !== undefined) return known;
  const isSentence = reason !== undefined && reason.includes(" ");
  return isSentence ? `${reason}.` : "Mail could not prepare this message.";
}

const editing = new Set<string>();

/** Runs one edit of a mail at a time, so that a double click takes it out once. */
async function editOnce(id: string, edit: () => Promise<void>): Promise<void> {
  if (editing.has(id)) return;
  editing.add(id);
  try {
    await edit();
  } finally {
    editing.delete(id);
  }
}

/** Actions on mail that was held back, failed or may not have arrived. */
export function createHeldMailActions(
  ctx: WorkspaceActionContext,
  reloadMail: (inboxId: string) => Promise<void>,
  cancelQueued: (inboxId: string | undefined, outboxId: string) => Promise<void>,
) {
  const refresh = async (inboxId: string | undefined) => {
    await ctx.refreshSnapshot();
    if (inboxId !== undefined) await reloadMail(inboxId);
  };
  return {
    sendHeldMail: async (outboxId: string, inboxId?: string): Promise<void> => {
      try {
        const res = await callDaemonRpc<{ readonly state: string }>("outbox.send", { outboxId });
        if (res.state === "confirmed") toast("This was already sent");
        else {
          toast("Queued to send", {
            action: { label: "Cancel", onAction: () => void cancelQueued(inboxId, outboxId) },
          });
        }
      } catch (err) {
        toastRpcError(err, "Could not send this message");
      }
      await refresh(inboxId);
    },
    editHeldMail: (outboxId: string, inboxId?: string): Promise<void> =>
      editOnce(outboxId, async () => {
        try {
          const res = await callDaemonRpc<{ readonly mail?: CancelledMail }>("outbox.edit", {
            outboxId,
          });
          if (res.mail === undefined) return;
          const email = restoreCancelledMail(res.mail);
          await callDaemonRpc("outbox.discard", { outboxId });
          if (email !== undefined) ctx.openCompose(email);
        } catch (err) {
          toastRpcError(err, "Could not open this message");
        }
        await refresh(inboxId);
      }),
  };
}
