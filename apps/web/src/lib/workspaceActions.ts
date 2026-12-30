import { toast } from "@ui-sdk/react/toast";
import type { Dispatch, SetStateAction } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  AccountSummary,
  AgentConnectionView,
  AgentConnectResult,
  InboxItemView,
  MailThreadDetail,
  RsvpHorizonView,
  WrittenText,
} from "@airdust/contracts";

import type { ForwardedOriginal } from "./composeHelpers.ts";
import { createDraftActions } from "./draftActions.ts";
import { createForwardMailAction } from "./forwardMailAction.ts";
import {
  type CancelledSend,
  createHeldMailActions,
  describeCancel,
  describeHeldMail,
  openRestoredMail,
  putBackMail,
  type QueuedMail,
  WAITING_FOR_NETWORK,
} from "./heldMailActions.ts";
import { changeMark, readMarkedItem } from "./inboxMarks.ts";
import { type InboxMove, moveInboxItem, restoreInboxItem } from "./inboxMoves.ts";
import type { ChosenFolder } from "./moveFolders.ts";
import { createNetworkActions } from "./networkActions.ts";
import { createNoteActions } from "./notes/noteActions.ts";
import { showFailure, undoTime } from "./notices.ts";
import { createReminderActions } from "./reminderActions.ts";
import { rememberMailDraftKey, resolveMailDraftKey } from "./reminderDraftKey.ts";
import { endReplyUndo, keepReplyUndo, offerReplyUndo } from "./replyUndo.ts";
import type { ReplyMode, SavedEmail } from "./savedDrafts.ts";
import type { LeavingItem } from "./useInboxFeed.ts";
import {
  createAgentAndSourceActions,
  createCalendarActions,
  runRpcWithToast,
} from "./workspaceActionHelpers.ts";
import { createChatActions } from "./workspaceChatActions.ts";
import type { AttachedFileItem, NavSection } from "./workspaceTypes.ts";

const NOT_SENT_LABEL = "Kept in Unsent, sending is off";

interface StagedMail {
  readonly outboxId: string;
  readonly state: string;
  readonly sendsAt?: number;
}

function describeNotQueued(state: string): string {
  if (state === "staged_no_send") return NOT_SENT_LABEL;
  return describeHeldMail(state) ?? "This is already being sent or has been sent";
}

function describeStagedMail({ state, sendsAt }: StagedMail): string {
  if (state !== "pending_undo") return describeNotQueued(state);
  return sendsAt === undefined ? WAITING_FOR_NETWORK : "Email queued to send";
}

/** Context needed to create daemon-backed workspace action dispatchers. */
export interface WorkspaceActionContext {
  readonly allowSend: boolean;
  readonly isOffline: boolean;
  /** Sample data stands still at this time. */
  readonly fixedNowMs: number | undefined;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly agents: ReadonlyArray<AgentConnectionView>;
  readonly refreshSnapshot: () => Promise<void>;
  readonly setMailDetail: (detail: MailThreadDetail | null) => void;
  readonly replaceRsvpHorizon: (inviteId: string, horizon: RsvpHorizonView | null) => void;
  readonly setSelectedInboxId: (
    next: string | null | ((prev: string | null) => string | null),
  ) => void;
  readonly findItem: (id: string) => InboxItemView | null | undefined;
  readonly isListed: (id: string) => boolean;
  readonly leaveList: (id: string) => LeavingItem;
  readonly countPick: () => void;
  readonly watchOpenings: () => () => boolean;
  readonly setInspectedHistoryId: (
    next: string | null | ((prev: string | null) => string | null),
  ) => void;
  readonly setAccountFilter: (acc: string | null) => void;
  readonly setSection: (sec: NavSection) => void;
  readonly setSelectedAgentId: Dispatch<SetStateAction<string>>;
  readonly openCalendarEvent: (eventId: string) => void;
  readonly openReminder: (reminderId: string) => void;
  readonly openNote: (noteId: string) => void;
  /** Opens a reminder from Unsent if it still exists, returning false when it was deleted. */
  readonly openReminderDraft: (reminderId: string) => boolean;
  readonly setActiveChannelId: (id: string) => void;
  readonly focusChatMessage: (messageId: string, threadParentId: string | null) => void;
  readonly setLastConnectedToken: (info: AgentConnectResult | null) => void;
  readonly openCompose: (
    email: SavedEmail,
    options?: { readonly keepActiveEvent?: boolean },
  ) => void;
  readonly openComposeUnlessBusy: (email: SavedEmail) => void;
  readonly openMail: (inboxId: string) => void;
}

/** Input payload for staging a local no-send mail reply. */
export interface StageMailReplyInput {
  readonly sendId?: string | undefined;
  readonly inboxId: string;
  readonly body: string;
  readonly written?: WrittenText | undefined;
  readonly to?: string | undefined;
  readonly cc?: string | undefined;
  readonly bcc?: string | undefined;
  readonly subject?: string | undefined;
  readonly replyToItemId?: string | undefined;
  readonly replyMode?: ReplyMode | undefined;
  readonly withSignature?: boolean | undefined;
  readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
}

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

async function reloadMailDetail(ctx: WorkspaceActionContext, inboxId: string): Promise<void> {
  try {
    ctx.setMailDetail(await callDaemonRpc<MailThreadDetail | null>("mail.getDetail", { inboxId }));
  } catch {
    ctx.setMailDetail(null);
  }
}

function resolveCancelDraftKey(
  { outboxId, inboxId, isInView }: QueuedMail,
  draftKey?: string,
): string | undefined {
  if (draftKey !== undefined) return draftKey;
  return isInView && inboxId !== undefined ? `mail:${inboxId}` : resolveMailDraftKey(outboxId);
}

function toastCancelOutcome(res: CancelledSend, isInView: boolean, isKeptUnsent: boolean): void {
  if (isKeptUnsent) return;
  const outcome = describeCancel(res, isInView);
  if (outcome !== undefined) toast(outcome);
}

async function cancelStagedReply(
  ctx: WorkspaceActionContext,
  mail: QueuedMail,
  draftKey?: string,
): Promise<boolean> {
  const { outboxId, inboxId, isInView } = mail;
  const rememberedKey = resolveCancelDraftKey(mail, draftKey);
  const hasMovedOn = ctx.watchOpenings();
  try {
    const res = await callDaemonRpc<CancelledSend>("outbox.cancel", { outboxId });
    endReplyUndo(outboxId);
    const restored = res.cancelled === true && res.isHeld !== true;
    const placed =
      restored && res.reopenedDraftInboxId === undefined
        ? await putBackMail(res.mail, inboxId, outboxId, rememberedKey)
        : undefined;
    const movedBeforeOpen = hasMovedOn();
    const alreadyOpened =
      res.reopenedDraftInboxId !== undefined ||
      openRestoredMail(ctx, placed, !isInView, () => movedBeforeOpen);
    await ctx.refreshSnapshot();
    if (res.reopenedDraftInboxId !== undefined) {
      if (!hasMovedOn()) ctx.openMail(res.reopenedDraftInboxId);
    } else if (inboxId !== undefined) await reloadMailDetail(ctx, inboxId);
    toastCancelOutcome(res, isInView, placed?.kind === "email" && movedBeforeOpen);
    return restored && !alreadyOpened && !hasMovedOn();
  } catch (err) {
    showFailure(err, "The message could not be taken back");
    offerReplyUndo(outboxId);
    return false;
  }
}

async function runStageMailReply(
  ctx: WorkspaceActionContext,
  input: StageMailReplyInput,
  draftKey?: string,
): Promise<boolean> {
  try {
    const res = await callDaemonRpc<StagedMail>("mail.stageReply", { ...input });
    rememberMailDraftKey(res.outboxId, input.inboxId, draftKey, res.state);
    void ctx.refreshSnapshot().then(() => reloadMailDetail(ctx, input.inboxId));
    if (res.state !== "pending_undo") toast(describeNotQueued(res.state));
    else {
      const mail = { outboxId: res.outboxId, inboxId: input.inboxId, isInView: false };
      keepReplyUndo(res.outboxId, {
        text: res.sendsAt === undefined ? WAITING_FOR_NETWORK : "Reply queued to send",
        sendsAt: res.sendsAt,
        undo: () => void cancelStagedReply(ctx, mail, draftKey),
      });
    }
    return true;
  } catch (err) {
    showFailure(err, "The reply was not sent");
    return false;
  }
}

async function runStageNewMail(
  ctx: WorkspaceActionContext,
  input: StageNewMailInput,
): Promise<boolean> {
  try {
    const res = await callDaemonRpc<StagedMail>("mail.stageNew", { ...input });
    void ctx.refreshSnapshot();
    toast(describeStagedMail(res), {
      ...undoTime(res.sendsAt),
      action: {
        label: "Cancel",
        onAction: () => {
          void cancelStagedReply(ctx, { outboxId: res.outboxId, isInView: false });
        },
      },
    });
    return true;
  } catch (err) {
    showFailure(err, "The mail was not sent");
    return false;
  }
}

async function toggleFlag(ctx: WorkspaceActionContext, id: string): Promise<void> {
  const item = ctx.findItem(id);
  const store = () =>
    runRpcWithToast(ctx, {
      method: "inbox.flag",
      failure: "The flag could not be changed",
      params: { id },
    });
  if (item === null || item === undefined) await store();
  else await changeMark(item, { name: "flagged", isOn: !readMarkedItem(item).flagged }, store);
}

function createInboxAndMailActions(ctx: WorkspaceActionContext) {
  const runMove = (id: string, move: InboxMove) => void moveInboxItem(ctx, id, move);
  return {
    settleItem: (id: string) => runMove(id, { method: "inbox.settle" }),
    archiveItem: (id: string) => runMove(id, { method: "inbox.archive" }),
    deleteItem: (id: string) => runMove(id, { method: "inbox.delete" }),
    moveToFolder: (id: string, folder: ChosenFolder) =>
      runMove(id, { method: "inbox.moveToFolder", params: folder }),
    restoreToInbox: (id: string) =>
      void (ctx.isListed(id)
        ? restoreInboxItem(ctx, id)
        : runRpcWithToast(ctx, {
            method: "inbox.undo",
            failure: "That could not be undone",
            params: { id },
          })),
    toggleFlag: (id: string) => void toggleFlag(ctx, id),
    snoozeItem: (id: string, label: string, wakeAt: number) =>
      runMove(id, {
        method: "inbox.snooze",
        params: { label, wakeAt },
      }),
    /** Sends a reply. `draftKey` names the box it was written in, when that is not the thread's. */
    stageMailReply: (input: StageMailReplyInput, draftKey?: string): Promise<boolean> =>
      runStageMailReply(ctx, input, draftKey),
    stageNewMail: (input: StageNewMailInput): Promise<boolean> => runStageNewMail(ctx, input),
    cancelOutboxItem: (mail: QueuedMail): Promise<boolean> => cancelStagedReply(ctx, mail),
  };
}

/** Creates the full suite of daemon-backed workspace action callbacks. */
export function createWorkspaceActions(ctx: WorkspaceActionContext) {
  const reloadMail = (inboxId: string) => reloadMailDetail(ctx, inboxId);
  const cancelQueued = async (mail: QueuedMail): Promise<void> => {
    await cancelStagedReply(ctx, mail);
  };
  return {
    ...createInboxAndMailActions(ctx),
    ...createChatActions(ctx),
    ...createCalendarActions(ctx),
    ...createReminderActions(ctx),
    ...createDraftActions(ctx, { reloadMail, cancelQueued }),
    ...createForwardMailAction(ctx),
    ...createHeldMailActions(ctx, reloadMail, cancelQueued),
    ...createAgentAndSourceActions(ctx),
    ...createNoteActions(ctx),
    ...createNetworkActions(ctx.refreshSnapshot),
  };
}
