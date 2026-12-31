// @effect-diagnostics globalDate:off
import { callDaemonRpc, DAEMON_UNREACHABLE_MESSAGE } from "@airdust/client-runtime/daemonClient";
import type { WrittenText } from "@airdust/contracts";

import { tell } from "./headerNotices.ts";
import type { QueuedMail } from "./heldMailActions.ts";
import { moveInboxItem, undoInboxMove } from "./inboxMoves.ts";
import {
  describeFailure,
  type FailureNotice,
  goesAtOnce,
  showFailure,
  undoTime,
} from "./notices.ts";
import { keepReplyUndo } from "./replyUndo.ts";
import { readRowName, readShownList, type ShownList, showRowNotice } from "./rowNotices.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";

export interface DraftPatch {
  readonly inboxId: string;
  /** Who the people of an event are invited from. */
  readonly senderId?: string | undefined;
  readonly closingText?: string | undefined;
  readonly closingWritten?: WrittenText | null | undefined;
  /** How often its agent had changed the draft that the text was typed over. */
  readonly shownEdits?: number | undefined;
  readonly withSignature?: boolean | undefined;
  readonly toggleClaimId?: string | undefined;
  readonly removeToEmail?: string | undefined;
  readonly addToRecipient?: { readonly name: string; readonly email: string } | undefined;
}

export interface ApproveDraftInput {
  readonly inboxId: string;
  readonly shownText: string;
  /** How often its agent had changed the draft that is shown. */
  readonly shownEdits: number | undefined;
  readonly withSignature?: boolean | undefined;
  readonly closingWritten?: WrittenText | undefined;
  readonly shouldOpen?: boolean | undefined;
  /** The list on screen when Approve was pressed. */
  readonly list: ShownList | undefined;
  /** Whether it then shows as a message in the chat where it was approved. */
  readonly showsAsMessage?: boolean | undefined;
}

interface ApproveDraftResult {
  readonly outboxId?: string;
  readonly state: string;
  readonly sendsAt?: number;
  readonly mailInboxId?: string;
}

/** How approving a draft went. After `changed` it says something else than what was approved. */
export type DraftApproval =
  | { readonly state: "approved" | "changed" }
  | { readonly state: "failed"; readonly failure: FailureNotice };

const NOT_SENT = "This may not have been sent and we don’t know why. Trying again is safe.";
const NOT_SENT_REPORT = "I approved a draft and could not see whether it was sent.";

interface ApprovedDraft extends Pick<ApproveDraftInput, "inboxId" | "list" | "showsAsMessage"> {
  readonly shouldOpen: boolean;
}

interface DraftApprovalHelpers {
  readonly reloadMail: (inboxId: string) => Promise<void>;
  readonly cancelQueued: (mail: QueuedMail) => Promise<void>;
}

/** Says that a draft was approved, and when it goes out. */
function describeApproval(state: string, sendsAt: number | undefined): string {
  if (state !== "pending_undo") return "Draft approved, not sent";
  if (sendsAt === undefined) return "Draft approved, goes out when you’re online";
  const seconds = Math.max(1, Math.round((sendsAt - Date.now()) / 1000));
  return `Draft approved, sending in ${String(seconds)} ${seconds === 1 ? "second" : "seconds"}`;
}

async function showApprovedInConversation(
  ctx: WorkspaceActionContext,
  res: ApproveDraftResult & { readonly outboxId: string; readonly mailInboxId: string },
  helpers: DraftApprovalHelpers,
  shouldOpen: boolean,
): Promise<void> {
  const mail = { outboxId: res.outboxId, inboxId: res.mailInboxId, isInView: false };
  const text = describeApproval(res.state, res.sendsAt);
  if (shouldOpen) ctx.openMail(res.mailInboxId);
  if (res.state === "pending_undo") {
    keepReplyUndo(res.outboxId, {
      text,
      sendsAt: res.sendsAt,
      undo: () => void helpers.cancelQueued(mail),
    });
  } else {
    tell(text, {
      ...undoTime(res.sendsAt),
      action: { label: "Undo", onAction: () => void helpers.cancelQueued(mail) },
    });
  }
  await ctx.refreshSnapshot();
  if (shouldOpen) await helpers.reloadMail(res.mailInboxId);
}

function describeRowApproval({ state, sendsAt }: ApproveDraftResult): string {
  if (state !== "pending_undo") return "Approved, not sent";
  return sendsAt === undefined ? "Goes out when you’re online" : "Sending in a few seconds";
}

async function finishStandaloneApproval(
  ctx: WorkspaceActionContext,
  res: ApproveDraftResult,
  { inboxId, list, shouldOpen, showsAsMessage }: ApprovedDraft,
): Promise<void> {
  const item = ctx.findItem(inboxId);
  const leaving = ctx.leaveList(inboxId);
  const isUndoneInChat =
    list === undefined && shouldOpen && showsAsMessage === true && res.state === "pending_undo";
  if (item !== undefined && item !== null && !isUndoneInChat && goesAtOnce(res.sendsAt)) {
    tell(`${readRowName(item)}: Sending`);
  } else if (item !== undefined && item !== null && !isUndoneInChat) {
    showRowNotice({
      item,
      name: readRowName(item),
      text: describeRowApproval(res),
      sendsAt: res.sendsAt,
      outboxId: res.outboxId,
      list,
      undo: () => undoInboxMove(ctx, { id: inboxId, outboxId: res.outboxId }),
    });
  }
  await ctx.refreshSnapshot();
  leaving.finish();
}

/** Discards a draft. Returns whether its own row did not say so, so that its chat has to. */
async function discardDraft(ctx: WorkspaceActionContext, inboxId: string): Promise<boolean> {
  const item = ctx.findItem(inboxId);
  const list = readShownList(inboxId);
  const isDiscarded = await moveInboxItem(ctx, inboxId, { method: "inbox.delete" });
  if (!isDiscarded) return false;
  if (item === undefined || item === null) return true;
  if (list === undefined && item.channelId !== undefined) return true;
  showRowNotice({
    item,
    name: readRowName(item),
    text: "Draft discarded",
    list,
    undo: () => undoInboxMove(ctx, { id: inboxId }),
  });
  return false;
}

async function showApproval(
  ctx: WorkspaceActionContext,
  res: ApproveDraftResult,
  approved: ApprovedDraft,
  helpers: DraftApprovalHelpers,
): Promise<void> {
  const { mailInboxId, outboxId } = res;
  if (mailInboxId === undefined || outboxId === undefined) {
    await finishStandaloneApproval(ctx, res, approved);
    return;
  }
  const queued = { ...res, outboxId, mailInboxId };
  await showApprovedInConversation(ctx, queued, helpers, approved.shouldOpen);
}

async function approveDraft(
  ctx: WorkspaceActionContext,
  input: ApproveDraftInput,
  helpers: DraftApprovalHelpers,
): Promise<DraftApproval> {
  const {
    inboxId,
    shownText,
    shownEdits,
    withSignature,
    closingWritten,
    shouldOpen = true,
  } = input;
  const hasMovedOn = ctx.watchOpenings();
  const refresh = () => ctx.refreshSnapshot().catch(() => undefined);
  let res: ApproveDraftResult | null;
  try {
    res = await callDaemonRpc<ApproveDraftResult | null>("drafts.stageApprove", {
      inboxId,
      shownText,
      shownEdits,
      withSignature,
      closingWritten,
    });
  } catch (err) {
    void refresh();
    return { state: "failed", failure: describeFailure(err, NOT_SENT, NOT_SENT_REPORT) };
  }
  if (res === null) {
    await refresh();
    return { state: "failed", failure: { text: "This draft no longer waits for approval" } };
  }
  if (res.state === "changed") {
    await refresh();
    return { state: "changed" };
  }
  const approved = { ...input, shouldOpen: shouldOpen && !hasMovedOn() };
  await showApproval(ctx, res, approved, helpers).catch((err: unknown) =>
    showFailure(err, "The draft was approved, but this window could not show it"),
  );
  return { state: "approved" };
}

/** Creates update, approval and discard actions for pending agent drafts. */
export function createDraftActions(ctx: WorkspaceActionContext, helpers: DraftApprovalHelpers) {
  return {
    discardDraft: (inboxId: string) => discardDraft(ctx, inboxId),
    restoreDraft: (inboxId: string) => undoInboxMove(ctx, { id: inboxId }),
    /**
     * Changes a draft. Returns whether it is as asked, which it also is when an address to add is
     * refused: there is nothing left to save then.
     */
    updateDraft: async (patch: DraftPatch): Promise<boolean> => {
      try {
        await callDaemonRpc("drafts.update", { ...patch });
        return true;
      } catch (err) {
        showFailure(err, "The draft could not be changed");
        const isRefused = err instanceof Error && err.message !== DAEMON_UNREACHABLE_MESSAGE;
        return isRefused && patch.addToRecipient !== undefined;
      }
    },
    /** Approves a draft as it is shown. */
    approveDraft: (input: ApproveDraftInput) => approveDraft(ctx, input, helpers),
  };
}
