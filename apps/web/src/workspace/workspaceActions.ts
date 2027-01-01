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

import { createDraftActions } from "../modules/agents/drafts/draftActions.ts";
import { isKeptByFlag } from "../modules/inbox/inboxItems.ts";
import {
  type InboxMove,
  moveInboxItem,
  restoreInboxItem,
  settleFlaggedItem,
} from "../modules/inbox/inboxMoves.ts";
import type { LeavingItem } from "../modules/inbox/list/useInboxFeed.ts";
import type { ChosenFolder } from "../modules/mail/folders/moveFolders.ts";
import { createForwardMailAction } from "../modules/mail/reply/forwardMailAction.ts";
import {
  type CancelledSend,
  createHeldMailActions,
  describeCancel,
  openRestoredMail,
  putBackMail,
  type QueuedMail,
  tellSent,
} from "../modules/mail/reply/heldMailActions.ts";
import { createNoteActions } from "../modules/notes/noteActions.ts";
import { createNetworkActions } from "../modules/outbox/networkActions.ts";
import { createReminderActions } from "../modules/reminders/reminderActions.ts";
import {
  rememberMailDraftKey,
  resolveMailDraftKey,
} from "../modules/reminders/reminderDraftKey.ts";
import type { ReplyMode, SavedEmail } from "../modules/writing/drafts/savedDrafts.ts";
import {
  describeNotQueued,
  type StagedMail,
  stageNewMail,
  type StageNewMailInput,
} from "../modules/writing/newMessage/newMailAction.ts";
import { tell } from "../window/headerNotices.ts";
import { showFailure } from "../window/notices.ts";
import {
  createAgentAndSourceActions,
  createCalendarActions,
  runRpcAndTell,
  toggleFlag,
} from "./workspaceActionHelpers.ts";
import { createChatActions } from "./workspaceChatActions.ts";
import type { AttachedFileItem, NavSection, SettingsPage } from "./workspaceTypes.ts";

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
  /** Whether the open list is one of what is put away, which an item leaves for the inbox. */
  readonly leavesWhenRestored: (id: string) => boolean;
  readonly leaveList: (id: string) => LeavingItem;
  readonly countPick: () => void;
  readonly watchOpenings: () => () => boolean;
  readonly setInspectedHistoryId: (
    next: string | null | ((prev: string | null) => string | null),
  ) => void;
  readonly setAccountFilter: (acc: string | null) => void;
  readonly setSection: (sec: NavSection) => void;
  readonly openSettings: (page: SettingsPage) => void;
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

function tellCancelOutcome(res: CancelledSend, isInView: boolean, isKeptUnsent: boolean): void {
  if (isKeptUnsent) return;
  const outcome = describeCancel(res, isInView);
  if (outcome !== undefined) tell(outcome);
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
    tellCancelOutcome(res, isInView, placed?.kind === "email" && movedBeforeOpen);
    return restored && !alreadyOpened && !hasMovedOn();
  } catch (err) {
    showFailure(err, "The message could not be taken back");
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
    if (res.state !== "pending_undo") tell(describeNotQueued(res.state));
    else if (draftKey !== undefined) {
      const mail = { outboxId: res.outboxId, inboxId: input.inboxId, isInView: false };
      tellSent("Reply sent", res.isWaiting, () => cancelStagedReply(ctx, mail, draftKey));
    }
    return true;
  } catch (err) {
    showFailure(err, "The reply was not sent");
    return false;
  }
}

function createInboxAndMailActions(ctx: WorkspaceActionContext) {
  const runMove = (id: string, move: InboxMove) => void moveInboxItem(ctx, id, move);
  const settleItem = (id: string) => {
    const item = ctx.findItem(id);
    if (item !== undefined && item !== null && isKeptByFlag(item))
      void settleFlaggedItem(ctx, item);
    else runMove(id, { method: "inbox.settle" });
  };
  return {
    settleItem,
    archiveItem: (id: string) => runMove(id, { method: "inbox.archive" }),
    deleteItem: (id: string) => runMove(id, { method: "inbox.delete" }),
    moveToFolder: (id: string, folder: ChosenFolder) =>
      runMove(id, { method: "inbox.moveToFolder", params: folder }),
    restoreToInbox: (id: string) =>
      void (ctx.leavesWhenRestored(id)
        ? restoreInboxItem(ctx, id)
        : runRpcAndTell(ctx, {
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
    stageNewMail: (input: StageNewMailInput): Promise<boolean> =>
      stageNewMail(input, {
        refresh: ctx.refreshSnapshot,
        takeBack: (outboxId) => cancelStagedReply(ctx, { outboxId, isInView: false }),
      }),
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
