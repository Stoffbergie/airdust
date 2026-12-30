import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { WrittenText } from "@airdust/contracts";

import type { ForwardedOriginal } from "./composeHelpers.ts";
import { tell } from "./headerNotices.ts";
import { describeHeldMail, WAITING_FOR_NETWORK } from "./heldMailActions.ts";
import { showFailure, undoTime } from "./notices.ts";
import { showSendingMail } from "./sendingMailRow.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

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
  readonly sendsAt?: number;
}

/** Says why a mail does not go out by itself now. */
export function describeNotQueued(state: string): string {
  if (state === "staged_no_send") return NOT_SENT_LABEL;
  return describeHeldMail(state) ?? "This is already being sent or has been sent";
}

function describeStagedMail({ state, sendsAt }: StagedMail): string {
  if (state !== "pending_undo") return describeNotQueued(state);
  return sendsAt === undefined ? WAITING_FOR_NETWORK : "Email queued to send";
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
    const { outboxId, state, sendsAt } = staged;
    const undo = () => takeBack(outboxId);
    const isInList =
      state === "pending_undo" &&
      sendsAt !== undefined &&
      showSendingMail({ ...input, outboxId, sendsAt }, undo);
    if (isInList) return true;
    tell(describeStagedMail(staged), {
      ...undoTime(sendsAt),
      action: { label: "Cancel", onAction: () => void undo() },
    });
    return true;
  } catch (err) {
    showFailure(err, "The mail was not sent");
    return false;
  }
}
