import { callDaemonRpc, DAEMON_UNREACHABLE_MESSAGE } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView, WrittenText } from "@airdust/contracts";

import { tell } from "../../../window/headerNotices.ts";
import { describeFailure, type FailureNotice, showFailure } from "../../../window/notices.ts";
import {
  endRowNotice,
  readRowName,
  readShownList,
  type ShownList,
  showRowNotice,
} from "../../../window/rowNotices.ts";
import type { WorkspaceActionContext } from "../../../workspace/workspaceActions.ts";
import { moveInboxItem, undoInboxMove } from "../../inbox/inboxMoves.ts";
import {
  type QueuedMail,
  tellSent,
  WAITING_FOR_NETWORK,
} from "../../mail/reply/heldMailActions.ts";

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

/** Asks the agent of a draft for changes. Returns whether that was kept. */
export type AskForChanges = (inboxId: string, feedback: string) => Promise<boolean>;

interface ApproveDraftResult {
  readonly outboxId?: string;
  readonly state: string;
  readonly isWaiting?: boolean;
  readonly mailInboxId?: string;
}

/** How approving a draft went. After `changed` it says something else than what was approved. */
export type DraftApproval =
  | { readonly state: "approved" | "changed" }
  | { readonly state: "failed"; readonly failure: FailureNotice };

const NOT_SENT = "Airdust did not answer when you approved this. Trying again is safe.";
const NOT_SENT_REPORT = "I approved a draft and could not see whether it was sent.";

interface ApprovedDraft extends Pick<ApproveDraftInput, "inboxId" | "list" | "showsAsMessage"> {
  readonly shouldOpen: boolean;
}

interface DraftApprovalHelpers {
  readonly reloadMail: (inboxId: string) => Promise<void>;
  readonly cancelQueued: (mail: QueuedMail) => Promise<void>;
}

async function showApprovedInConversation(
  ctx: WorkspaceActionContext,
  res: ApproveDraftResult & { readonly outboxId: string; readonly mailInboxId: string },
  helpers: DraftApprovalHelpers,
  shouldOpen: boolean,
): Promise<void> {
  const mail = { outboxId: res.outboxId, inboxId: res.mailInboxId, isInView: false };
  const takeBack = () => helpers.cancelQueued(mail);
  if (shouldOpen) ctx.openMail(res.mailInboxId);
  if (res.state !== "pending_undo") {
    tell("Draft approved, not sent", { action: { label: "Undo", onAction: takeBack } });
  } else if (!shouldOpen) tellSent("Draft approved and sent", res.isWaiting, takeBack);
  await ctx.refreshSnapshot();
  if (shouldOpen) await helpers.reloadMail(res.mailInboxId);
}

/** Says in the place of a draft that it was approved, or in the header when it went out. */
function tellApproved(
  ctx: WorkspaceActionContext,
  { state, isWaiting, outboxId }: ApproveDraftResult,
  { item, list }: { readonly item: InboxItemView; readonly list: ShownList | undefined },
): void {
  const name = readRowName(item);
  const isQueued = state === "pending_undo";
  if (isQueued && isWaiting !== true) {
    tell(`${name}: Sent`);
    return;
  }
  const text = isQueued ? WAITING_FOR_NETWORK : "Approved, not sent";
  const undo = () => undoInboxMove(ctx, { id: item.id, outboxId });
  showRowNotice({ item, name, text, list, undo });
}

async function finishStandaloneApproval(
  ctx: WorkspaceActionContext,
  res: ApproveDraftResult,
  { inboxId, list, shouldOpen, showsAsMessage }: ApprovedDraft,
): Promise<void> {
  const item = ctx.findItem(inboxId);
  const leaving = ctx.leaveList(inboxId, "elsewhere");
  const isShownInChat =
    list === undefined && shouldOpen && showsAsMessage === true && res.state === "pending_undo";
  if (item !== undefined && item !== null && !isShownInChat) tellApproved(ctx, res, { item, list });
  await ctx.refreshSnapshot();
  leaving.finish();
}

/** Discards a draft. Returns whether its own row did not say so, so that its chat has to. */
async function discardDraft(
  ctx: WorkspaceActionContext,
  inboxId: string,
  onBack?: () => void,
): Promise<boolean> {
  const item = ctx.findItem(inboxId);
  const list = readShownList(inboxId);
  const isDiscarded = await moveInboxItem(ctx, inboxId, {
    method: "inbox.delete",
    endOwnWords: () => {
      endRowNotice(inboxId);
      onBack?.();
    },
  });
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
    discardDraft: (inboxId: string, onBack?: () => void) => discardDraft(ctx, inboxId, onBack),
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
    /**
     * Asks the agent of a draft for changes, or with no words takes that back. Returns whether that
     * was kept.
     */
    askForChanges: async (inboxId: string, feedback: string): Promise<boolean> => {
      try {
        await callDaemonRpc("drafts.giveFeedback", { inboxId, feedback });
        await ctx.refreshSnapshot().catch(() => undefined);
        return true;
      } catch (err) {
        showFailure(err, "The changes could not be asked for");
        return false;
      }
    },
    /** Approves a draft as it is shown. */
    approveDraft: (input: ApproveDraftInput) => approveDraft(ctx, input, helpers),
  };
}
