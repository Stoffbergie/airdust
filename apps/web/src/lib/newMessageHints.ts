// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NewMessageHints } from "@airdust/contracts";

import { isAttaching } from "./draftActivity.ts";
import { listPeople } from "./replyPeople.ts";
import {
  EMPTY_REPLY,
  isEmptyEmail,
  isStarted,
  newDraftId,
  readReply,
  removeSavedEmail,
  type SavedEmail,
  saveEmail,
  saveReply,
} from "./savedDrafts.ts";

const TYPING_PAUSE_MS = 200;
const NO_HINTS: NewMessageHints = { people: [] };

/** Everyone a new email goes to so far, by address. */
export function listChosen({ target, cc, bcc }: SavedEmail): ReadonlyArray<string> {
  return listPeople(target, cc, bcc).map(({ address }) => address.toLowerCase());
}

/** Looks up what a new email may belong to and whom to send it to, in the account it goes out from. */
export function useNewMessageHints(
  accountId: string | undefined,
  email: SavedEmail,
): NewMessageHints {
  const [found, setFound] = useState<{ accountId: string; hints: NewMessageHints }>();
  const { subject } = email;
  const chosen = listChosen(email).join(",");
  useEffect(() => {
    if (accountId === undefined) return undefined;
    let isCurrent = true;
    const load = async () => {
      const params = { accountId, subject, chosen: chosen.split(",").filter(Boolean) };
      const hints = await callDaemonRpc<NewMessageHints>("mail.getNewMessageHints", params);
      if (isCurrent) setFound({ accountId, hints });
    };
    const timer = setTimeout(() => void load().catch(() => undefined), TYPING_PAUSE_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [accountId, subject, chosen]);
  const hints = found?.accountId === accountId ? (found?.hints ?? NO_HINTS) : NO_HINTS;
  if (email.original !== undefined || email.mayHaveBeenSent === true) {
    return { people: hints.people };
  }
  return hints;
}

/**
 * Moves a new email into the conversation it belongs to, as its unfinished reply, and tells whether
 * it did. The people chosen for it stay the ones who get it. A reply that was started there is left
 * alone, and so is an email that passes on another one: then both stay where they are.
 */
export function moveToConversation(
  email: SavedEmail,
  { inboxId, replySubject }: NonNullable<NewMessageHints["going"]>,
): boolean {
  if (isEmptyEmail(email)) return true;
  const key = `mail:${inboxId}`;
  const isTaken = isStarted(readReply(key)) || readReply(key).setAside !== undefined;
  const isBlocked =
    isTaken ||
    isAttaching(email.id) ||
    email.original !== undefined ||
    email.mayHaveBeenSent === true;
  if (isBlocked) {
    saveEmail(email);
    return false;
  }
  const { target: to, cc, bcc, body: text, written, attachments, withSignature } = email;
  const hasPeople = listChosen(email).length > 0;
  saveReply(key, {
    ...EMPTY_REPLY,
    ...(hasPeople && { replyMode: "chosen", people: { to, cc, bcc, subject: replySubject } }),
    id: newDraftId("reply"),
    text,
    written,
    attachments,
    withSignature,
  });
  removeSavedEmail(email.id);
  return true;
}
