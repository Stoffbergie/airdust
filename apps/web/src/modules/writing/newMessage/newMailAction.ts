import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { WrittenText } from "@airdust/contracts";

import { tell } from "../../../window/headerNotices.ts";
import { showFailure } from "../../../window/notices.ts";
import type { AttachedFileItem } from "../../../workspace/workspaceTypes.ts";
import { describeHeldMail, tellSent } from "../../mail/reply/heldMailActions.ts";
import type { ForwardedOriginal } from "../drafts/composeHelpers.ts";
import { showSentMail } from "./sentMailRow.ts";

const NOT_SENT_LABEL = "Kept in Unsent, sending is off";

/** Input payload for staging a brand-new composed email locally (no-send). */
export interface StageNewMailInput {
  readonly sendId: string;
  readonly accountId: string;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly body: string;
  readonly written?: WrittenText | undefined;
  readonly attachments: ReadonlyArray<AttachedFileItem>;
  readonly original?: ForwardedOriginal | undefined;
  readonly withSignature?: boolean | undefined;
}

export interface StagedMail {
  readonly outboxId: string;
  readonly state: string;
  readonly isWaiting?: boolean;
}

/** Says why a mail does not go out by itself now. */
export function describeNotQueued(state: string): string {
  if (state === "staged_no_send") return NOT_SENT_LABEL;
  return describeHeldMail(state) ?? "This has been sent already";
}

/** Sends a new mail, and says so on top of the inbox it belongs in or else in the header. */
export async function stageNewMail(
  input: StageNewMailInput,
  {
    refresh,
    takeBack,
  }: {
    readonly refresh: () => Promise<void>;
    readonly takeBack: (outboxId: string) => Promise<boolean>;
  },
): Promise<boolean> {
  try {
    const staged = await callDaemonRpc<StagedMail>("mail.stageNew", { ...input });
    void refresh();
    const { outboxId, state, isWaiting } = staged;
    if (state !== "pending_undo") tell(describeNotQueued(state));
    else if (isWaiting === true || !showSentMail({ ...input, outboxId })) {
      tellSent("Email sent", isWaiting, () => takeBack(outboxId));
    }
    return true;
  } catch (err) {
    showFailure(err, "The mail was not sent");
    return false;
  }
}
