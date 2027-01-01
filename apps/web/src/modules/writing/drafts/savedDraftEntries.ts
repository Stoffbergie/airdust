import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatSourceId, InboxItemView } from "@airdust/contracts";
import { labelRecipients } from "@airdust/shared/mail/mailRecipients";

import { readShownList, showRowNotice } from "../../../window/rowNotices.ts";
import type { useAirdustWorkspace } from "../../../workspace/useAirdustWorkspace.ts";
import { isFolderRow } from "../../inbox/inboxItems.ts";
import {
  forgetDiscardedDraft,
  holdDiscardedDraft,
  isDraftOpen,
  isDraftSending,
  readUploads,
  withDiscardedFiles,
} from "./draftActivity.ts";
import {
  hasStoredRaw,
  listSavedKeys,
  listWaitingFileIds,
  readRaw,
  writeRaw,
} from "./draftStorage.ts";
import { restoreCancelledMail } from "./restoreDraft.ts";
import {
  EMPTY_REPLY,
  isStarted,
  isTied,
  readEmails,
  readReply,
  readStartedReply,
  removeSavedEmail,
  removeSavedReply,
  type SavedEmail,
  type SavedReply,
  saveEmail,
  saveReply,
  useSavedDrafts,
} from "./savedDrafts.ts";

/** One unfinished local draft (new email or reply) saved in this window. */
export interface LocalDraftEntry {
  readonly id: string;
  /** The app it goes out with. */
  readonly source: ChatSourceId | "mail";
  readonly title: string;
  readonly recipients: string;
  readonly preview: string;
  readonly fileNames: ReadonlyArray<string>;
  readonly canOpen: boolean;
  readonly inboxId?: string | undefined;
  readonly draftKey?: string | undefined;
  readonly reminderId?: string | undefined;
  readonly email?: SavedEmail | undefined;
}

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface ReplyLookup {
  readonly inboxId: string;
  readonly draftKey?: string | undefined;
}

interface RepliedItems {
  readonly revision: number;
  readonly items: ReadonlyMap<string, InboxItemView>;
}

function getItem(id: string): Promise<InboxItemView | null> {
  return callDaemonRpc<InboxItemView | null>("inbox.getItem", { id });
}

function remainingOnSource(rawFrom: SavedReply): SavedReply {
  const isTopMoved = isStarted(rawFrom) || rawFrom.movedFromNew === true;
  if (isTopMoved) return rawFrom.setAside ?? EMPTY_REPLY;
  return { ...rawFrom, setAside: rawFrom.setAside?.setAside };
}

function persistMovedReply(
  from: string,
  to: string,
  nextTarget: SavedReply,
  nextFrom: SavedReply,
): boolean {
  const fromWasStored = hasStoredRaw(`mail:${from}`);
  const prevTarget = readRaw(`mail:${to}`);
  const prevFrom = readRaw(`mail:${from}`);
  if (!saveReply(`mail:${to}`, nextTarget) && fromWasStored) {
    writeRaw(`mail:${to}`, prevTarget);
    return false;
  }
  if (!saveReply(`mail:${from}`, nextFrom) && fromWasStored) {
    writeRaw(`mail:${to}`, prevTarget);
    writeRaw(`mail:${from}`, prevFrom);
    return false;
  }
  return true;
}

/**
 * Moves an unfinished reply to the conversation its message is in now. It stays where it is while
 * it is being sent or gets a file, and while that conversation has an unfinished reply of its own.
 */
function moveSavedReply(reply: SavedReply, from: string, to: string): boolean {
  const rawFrom = readReply(`mail:${from}`);
  const current = readStartedReply(`mail:${from}`);
  const hasStarted = isStarted(current) || current.movedFromNew === true;
  const isBusy = isDraftSending(`mail:${from}`) || readUploads(current.id ?? "").length > 0;
  const target = readReply(`mail:${to}`);
  const isTaken =
    isStarted(target) || target.movedFromNew === true || target.setAside !== undefined;
  if (!hasStarted || isBusy || isTaken || current.answeredItemId !== reply.answeredItemId) {
    return false;
  }
  return persistMovedReply(
    from,
    to,
    { ...current, setAside: isTied(target) ? target : undefined },
    remainingOnSource(rawFrom),
  );
}

function updateReminderInboxId(draftKey: string, nextInboxId: string): boolean {
  if (isDraftSending(draftKey)) return false;
  const current = readReply(draftKey);
  if (current.mailInboxId !== nextInboxId) {
    saveReply(draftKey, { ...current, mailInboxId: nextInboxId });
  }
  return true;
}

/**
 * Finds the mail an unsent reply belongs to. When Apple Mail has given its conversation another id,
 * the message the reply answers leads there. A mail that was only filed keeps its reply where it
 * is, because its conversation comes back under the same id.
 */
async function findRepliedItem({ inboxId, draftKey }: ReplyLookup): Promise<InboxItemView | null> {
  const item = await getItem(inboxId);
  const key = draftKey ?? `mail:${inboxId}`;
  const reply = readStartedReply(key);
  if (item !== null || reply.answeredItemId === undefined) return item;
  const moved = await getItem(reply.answeredItemId);
  if (moved === null || isFolderRow(moved)) return null;
  const didUpdate = key.startsWith("mail:")
    ? moveSavedReply(reply, inboxId, moved.id)
    : updateReminderInboxId(key, moved.id);
  return didUpdate ? moved : null;
}

function lookupKeyOf({ inboxId, draftKey }: ReplyLookup): string {
  return draftKey ?? inboxId;
}

function useRepliedItems(
  lookups: ReadonlyArray<ReplyLookup>,
  revision: number,
): ReadonlyMap<string, InboxItemView> {
  const [found, setFound] = useState<RepliedItems>({ revision, items: new Map() });
  const serialized = JSON.stringify([
    ...new Map(lookups.map((entry) => [lookupKeyOf(entry), entry])).values(),
  ]);
  useEffect(() => {
    let active = true;
    const entries = JSON.parse(serialized) as ReadonlyArray<ReplyLookup>;
    void Promise.all(entries.map((entry) => findRepliedItem(entry).catch(() => undefined))).then(
      (answers) => {
        if (!active) return;
        setFound((before) => {
          const next = new Map<string, InboxItemView>();
          entries.forEach((entry, index) => {
            const key = lookupKeyOf(entry);
            const answer = answers[index] === undefined ? before.items.get(key) : answers[index];
            if (answer !== undefined && answer !== null) next.set(key, answer);
          });
          return { revision, items: next };
        });
      },
    );
    return () => {
      active = false;
    };
  }, [serialized, revision]);
  return found.items;
}

function titleForReply(item: InboxItemView | undefined, reminderTitle: string | undefined): string {
  if (item !== undefined) return `Re: ${item.title}`;
  return reminderTitle ?? "Reply";
}

function describeEmail(
  email: SavedEmail,
): Pick<LocalDraftEntry, "source" | "title" | "recipients"> {
  const { chat } = email;
  if (chat !== undefined) {
    const title = chat.people.map(({ name }) => name).join(", ");
    return { source: chat.account.source, title, recipients: "" };
  }
  return {
    source: "mail",
    title: email.subject || "(no subject)",
    recipients: labelRecipients({ ...email, to: email.target }),
  };
}

/** Lists unfinished local drafts and keeps saved replies linked when Apple Mail moves a thread. */
export function useLocalDrafts(ws: Workspace): ReadonlyArray<LocalDraftEntry> {
  const { emails, replies } = useSavedDrafts();
  const isOutboxOpen = ws.section === "outbox";
  const isInboxShown = ws.section === "inbox";
  const openReplyId = isInboxShown ? ws.selectedInboxItem?.id : undefined;
  const shownEmails = isOutboxOpen
    ? emails
    : emails.filter((email) => !isDraftOpen(`email:${email.id}`));
  const shownReplies = replies.filter((reply) => {
    if (isOutboxOpen) return true;
    if (reply.reminderId !== undefined) return !isDraftOpen(reply.draftKey);
    return reply.inboxId !== openReplyId;
  });
  const items = useRepliedItems(
    shownReplies.map(({ inboxId, draftKey }) => ({ inboxId, draftKey })),
    ws.revision,
  );
  return [
    ...shownEmails.map((email) => ({
      id: `draft:${email.id}`,
      ...describeEmail(email),
      preview: email.body.trim() || email.attachments.map((file) => file.name).join(", "),
      fileNames: email.attachments.map((file) => file.name),
      canOpen: true,
      email,
    })),
    ...shownReplies.map((reply) => {
      const item = items.get(reply.draftKey) ?? items.get(reply.inboxId);
      const reminder =
        reply.reminderId === undefined
          ? undefined
          : ws.reminders.find(({ id }) => id === reply.reminderId);
      return {
        id: `reply:${reply.draftKey}:${reply.id ?? ""}`,
        source: "mail" as const,
        title: titleForReply(item, reminder?.title),
        recipients: reply.recipients ?? labelRecipients({ to: item?.sender ?? "" }),
        preview: reply.text.trim() || reply.attachments.map((file) => file.name).join(", "),
        fileNames: reply.attachments.map((file) => file.name),
        canOpen: reminder?.completed === true || item !== undefined,
        inboxId: item?.id ?? reply.inboxId,
        draftKey: reply.draftKey,
        reminderId: reply.reminderId,
      };
    }),
  ];
}

function withSetAside(reply: SavedReply): ReadonlyArray<SavedReply> {
  return reply.setAside === undefined ? [reply] : [reply, ...withSetAside(reply.setAside)];
}

/** Tells the daemon which files are still wanted, so that it does not clear them away as unused. */
export function useKeepSavedFiles(isLoaded: boolean): void {
  useEffect(() => {
    if (!isLoaded) return;
    const emails = readEmails().filter((email) => !isDraftSending(email.id));
    const mailKeys = listSavedKeys("mail:").filter((key) => !isDraftSending(key));
    const keys = [...mailKeys, ...listSavedKeys("chat:"), ...listSavedKeys("reminder:")];
    const replies = keys.flatMap((key) => withSetAside(readReply(key)));
    const ids = [
      ...[...emails, ...replies].flatMap(({ attachments }) => attachments).map((file) => file.id),
      ...emails.flatMap(({ original }) => original ?? []).map((file) => file.id),
      ...listWaitingFileIds(),
    ];
    if (ids.length > 0) void callDaemonRpc("mail.keepFiles", { ids }).catch(() => undefined);
  }, [isLoaded]);
}

/** Discards one local draft and says so in its place, with a way to undo that. */
export function discardLocalDraftWithUndo(draft: LocalDraftEntry): void {
  const list = readShownList(draft.id);
  const item = list?.rows.find(({ id }) => id === draft.id) ?? draft;
  const notice = { item, name: draft.title, text: "Draft discarded", list };
  if (draft.email !== undefined) {
    const saved = draft.email;
    removeSavedEmail(saved.id);
    holdDiscardedDraft(saved.id, saved.attachments);
    showRowNotice({
      ...notice,
      undo: () => {
        saveEmail(withDiscardedFiles(saved));
        return Promise.resolve(true);
      },
      onEnd: () => forgetDiscardedDraft(saved.id),
    });
    return;
  }
  if (draft.inboxId !== undefined) {
    const removed = removeSavedReply(draft.inboxId, draft.draftKey);
    showRowNotice({
      ...notice,
      undo: () => {
        restoreCancelledMail(removed, draft.draftKey);
        return Promise.resolve(true);
      },
    });
  }
}
