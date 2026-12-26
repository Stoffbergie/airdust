import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView, UnsentMailView } from "@airdust/contracts";
import { labelRecipients } from "@airdust/shared/mailRecipients";

import { isDraftSending, readUploads } from "./draftActivity.ts";
import { describeHeldMail, LOOKING_FOR_ANSWERS } from "./heldMailActions.ts";
import { isFolderRow } from "./inboxItems.ts";
import {
  isStarted,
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
  readonly held?: UnsentMailView | undefined;
  readonly email?: SavedEmail | undefined;
}

const WAITS_BY_ITSELF = new Set<string | undefined>(["waiting_for_network", LOOKING_FOR_ANSWERS]);

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface RepliedItems {
  readonly revision: number;
  readonly items: ReadonlyArray<InboxItemView>;
}

function getItem(id: string): Promise<InboxItemView | null> {
  return callDaemonRpc<InboxItemView | null>("inbox.getItem", { id });
}

/**
 * Moves an unfinished reply to the conversation its message is in now. It stays where it is while
 * it is being sent or gets a file, and while that conversation has an unfinished reply of its own.
 */
function moveSavedReply(reply: SavedReply, from: string, to: string): void {
  const current = readStartedReply(`mail:${from}`);
  const isBusy = isDraftSending(`mail:${from}`) || readUploads(current.id ?? "").length > 0;
  const isTaken = isStarted(readStartedReply(`mail:${to}`));
  if (isBusy || isTaken || current.answeredItemId !== reply.answeredItemId) return;
  saveReply(`mail:${to}`, { ...current, setAside: undefined });
  removeSavedReply(from);
}

/**
 * Finds the mail an unsent reply belongs to. When Apple Mail has given its conversation another id,
 * the message the reply answers leads there. A mail that was only filed keeps its reply where it
 * is, because its conversation comes back under the same id.
 */
async function findRepliedItem(inboxId: string): Promise<InboxItemView | null> {
  const item = await getItem(inboxId);
  const reply = readStartedReply(`mail:${inboxId}`);
  if (item !== null || reply.answeredItemId === undefined) return item;
  const moved = await getItem(reply.answeredItemId);
  if (moved !== null && !isFolderRow(moved)) moveSavedReply(reply, inboxId, moved.id);
  return moved;
}

/**
 * Looks up the mails that unsent replies belong to, also when they have left the inbox, and again
 * on each reload, as one follows a lost connection. A lookup that fails keeps what was found
 * before.
 */
function useRepliedItems(
  inboxIds: ReadonlyArray<string>,
  revision: number,
): ReadonlyArray<InboxItemView> {
  const [found, setFound] = useState<RepliedItems>({ revision, items: [] });
  const idList = [...new Set(inboxIds)].join("\n");
  useEffect(() => {
    let active = true;
    const ids = idList.split("\n").filter((id) => id.length > 0);
    const lookups = ids.map((id) => findRepliedItem(id).catch(() => undefined));
    void Promise.all(lookups).then((answers) => {
      if (!active) return;
      setFound((before) => {
        const items = answers.map((answer, index) =>
          answer === undefined ? before.items.find(({ id }) => id === ids[index]) : answer,
        );
        return { revision, items: items.filter((item) => item !== undefined && item !== null) };
      });
    });
    return () => {
      active = false;
    };
  }, [idList, revision]);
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
  items: ReadonlyArray<InboxItemView>,
  isOffline: boolean,
): UnsentMail {
  const item = items.find((entry) => entry.id === held.inboxId);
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

/** Everything written but not sent, leaving out the text that is on screen right now. */
export function useUnsentMail(ws: Workspace): ReadonlyArray<UnsentMail> {
  const { emails, replies } = useSavedDrafts();
  const isListOpen = ws.activeModal === "unsent";
  const openReplyId = ws.section === "inbox" ? ws.selectedInboxItem?.id : undefined;
  const shownEmails = ws.activeModal === "compose" ? [] : emails;
  const shownReplies = replies.filter((reply) => isListOpen || reply.inboxId !== openReplyId);
  const heldMail = ws.snapshot?.unsentMail ?? [];
  const isOffline = ws.snapshot?.network?.state === "offline";
  const items = useRepliedItems(
    [...heldMail, ...shownReplies].flatMap(({ inboxId }) => inboxId ?? []),
    ws.revision,
  );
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
      const item = items.find((entry) => entry.id === reply.inboxId);
      return {
        id: `reply-${reply.inboxId}`,
        title: item === undefined ? "Reply" : `Re: ${item.title}`,
        recipients: reply.recipients ?? labelRecipients({ to: item?.sender ?? "" }),
        preview: reply.text.trim() || listNames(reply.attachments),
        status: "Not finished.",
        isProblem: false,
        canEdit: item !== undefined,
        inboxId: reply.inboxId,
      };
    }),
  ];
}
