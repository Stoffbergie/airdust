import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView, UnsentMailView } from "@airdust/contracts";
import { labelRecipients } from "@airdust/shared/mailRecipients";

import { isDraftOpen, isDraftSending, readUploads } from "./draftActivity.ts";
import { describeHeldMail, LOOKING_FOR_ANSWERS } from "./heldMailActions.ts";
import { isFolderRow } from "./inboxItems.ts";
import {
  isStarted,
  readReply,
  readStartedReply,
  removeSavedReply,
  type SavedEmail,
  type SavedReply,
  saveReply,
  useSavedDrafts,
} from "./savedDrafts.ts";
import type { useAirdustWorkspace } from "./useAirdustWorkspace.ts";

/** One mail that has not gone out: queued mail that is held, or text that was never sent. */
export interface UnsentMail {
  readonly id: string;
  readonly title: string;
  readonly recipients: string;
  readonly preview: string;
  readonly status: string;
  readonly isProblem: boolean;
  readonly canEdit: boolean;
  readonly inboxId?: string | undefined;
  readonly draftKey?: string | undefined;
  readonly reminderId?: string | undefined;
  readonly held?: UnsentMailView | undefined;
  readonly email?: SavedEmail | undefined;
}

const WAITS_BY_ITSELF = new Set<string | undefined>(["waiting_for_network", LOOKING_FOR_ANSWERS]);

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

/**
 * Moves an unfinished reply to the conversation its message is in now. It stays where it is while
 * it is being sent or gets a file, and while that conversation has an unfinished reply of its own.
 */
function moveSavedReply(reply: SavedReply, from: string, to: string): boolean {
  const current = readStartedReply(`mail:${from}`);
  const isBusy = isDraftSending(`mail:${from}`) || readUploads(current.id ?? "").length > 0;
  const isTaken = isStarted(readStartedReply(`mail:${to}`));
  if (isBusy || isTaken || current.answeredItemId !== reply.answeredItemId) return false;
  saveReply(`mail:${to}`, { ...current, setAside: undefined });
  removeSavedReply(from);
  return true;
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

/**
 * Looks up the mails that unsent replies belong to, also when they have left the inbox, and again
 * on each reload, as one follows a lost connection. A lookup that fails keeps what was found
 * before.
 */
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

function listNames(files: ReadonlyArray<{ readonly name: string }>): string {
  return files.map((file) => file.name).join(", ");
}

/** One that waited for a connection keeps saying so until its turn, also when there is one again. */
function describeStatus({ state, reason }: UnsentMailView, isOffline: boolean): string {
  if (reason === "waiting_for_network" && !isOffline) return "Queued to send";
  return describeHeldMail(state, reason) ?? "Waits until you send it.";
}

function describeHeld(
  held: UnsentMailView,
  items: ReadonlyMap<string, InboxItemView>,
  isOffline: boolean,
): UnsentMail {
  const item = held.inboxId === undefined ? undefined : items.get(held.inboxId);
  return {
    id: held.id,
    title: held.subject || (item === undefined ? "(no subject)" : `Re: ${item.title}`),
    recipients: held.recipients,
    preview: held.preview,
    status: describeStatus(held, isOffline),
    isProblem: held.state !== "staged_no_send" && !WAITS_BY_ITSELF.has(held.reason),
    canEdit: held.kind === "new" || item !== undefined,
    inboxId: held.inboxId,
    held,
  };
}

function titleForReply(item: InboxItemView | undefined, reminderTitle: string | undefined): string {
  if (item !== undefined) return `Re: ${item.title}`;
  return reminderTitle ?? "Reply";
}

/** Everything written but not sent, leaving out the text that is on screen right now. */
export function useUnsentMail(ws: Workspace): ReadonlyArray<UnsentMail> {
  const { emails, replies } = useSavedDrafts();
  const isListOpen = ws.activeModal === "unsent";
  const openReplyId = ws.section === "inbox" ? ws.selectedInboxItem?.id : undefined;
  const shownEmails = ws.activeModal === "compose" ? [] : emails;
  const shownReplies = replies.filter((reply) => {
    if (isListOpen) return true;
    if (reply.reminderId !== undefined) return !isDraftOpen(reply.draftKey);
    return reply.inboxId !== openReplyId;
  });
  const heldMail = ws.snapshot?.unsentMail ?? [];
  const isOffline = ws.snapshot?.network?.state === "offline";
  const lookups: ReadonlyArray<ReplyLookup> = [
    ...heldMail.flatMap(({ inboxId }) => (inboxId === undefined ? [] : [{ inboxId }])),
    ...shownReplies.map(({ inboxId, draftKey }) => ({ inboxId, draftKey })),
  ];
  const items = useRepliedItems(lookups, ws.revision);
  return [
    ...heldMail.map((held) => describeHeld(held, items, isOffline)),
    ...shownEmails.map((email) => ({
      id: `draft-${email.id}`,
      title: email.subject || "(no subject)",
      recipients: labelRecipients({ ...email, to: email.target }),
      preview: email.body.trim() || listNames(email.attachments),
      status: "Not finished.",
      isProblem: false,
      canEdit: true,
      email,
    })),
    ...shownReplies.map((reply) => {
      const item = items.get(reply.draftKey) ?? items.get(reply.inboxId);
      const reminder =
        reply.reminderId === undefined
          ? undefined
          : ws.reminders.find(({ id }) => id === reply.reminderId);
      return {
        id: `reply-${reply.draftKey}`,
        title: titleForReply(item, reminder?.title),
        recipients: reply.recipients ?? labelRecipients({ to: item?.sender ?? "" }),
        preview: reply.text.trim() || listNames(reply.attachments),
        status: "Not finished.",
        isProblem: false,
        canEdit: reminder?.completed === true || item !== undefined,
        inboxId: item?.id ?? reply.inboxId,
        draftKey: reply.draftKey,
        reminderId: reply.reminderId,
      };
    }),
  ];
}
