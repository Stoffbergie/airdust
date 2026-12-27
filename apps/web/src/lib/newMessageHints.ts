// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NewMessageHints } from "@airdust/contracts";
import { labelRecipients } from "@airdust/shared/mailRecipients";

import { isAttaching } from "./draftActivity.ts";
import { isStorageRefused } from "./draftStorage.ts";
import { listPeople } from "./replyPeople.ts";
import {
  EMAILS_KEY,
  EMPTY_REPLY,
  isEmptyEmail,
  isTied,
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
  revision: number,
): NewMessageHints {
  const [found, setFound] = useState<{
    readonly accountId: string;
    readonly inputKey: string;
    readonly revision: number;
    readonly hints: NewMessageHints;
  }>();
  const { subject } = email;
  const chosen = listChosen(email).join(",");
  const inputKey = JSON.stringify([accountId ?? "", subject, chosen]);
  useEffect(() => {
    if (accountId === undefined) return undefined;
    let isCurrent = true;
    const load = async () => {
      const params = { accountId, subject, chosen: chosen.split(",").filter(Boolean) };
      const hints = await callDaemonRpc<NewMessageHints>("mail.getNewMessageHints", params);
      if (isCurrent) setFound({ accountId, inputKey, revision, hints });
    };
    const timer = setTimeout(
      () =>
        void load().catch(() => {
          if (isCurrent) {
            setFound((prev) =>
              prev?.accountId === accountId
                ? { accountId, inputKey: "", revision, hints: { people: prev.hints.people } }
                : undefined,
            );
          }
        }),
      TYPING_PAUSE_MS,
    );
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [accountId, subject, chosen, inputKey, revision]);
  const people =
    found !== undefined && found.accountId === accountId ? found.hints.people : NO_HINTS.people;
  const canMove =
    email.original === undefined && email.mayHaveBeenSent !== true && subject.trim().length > 0;
  const going = canMove && found?.inputKey === inputKey ? found.hints.going : undefined;
  return { people, ...(going !== undefined && { going }) };
}

function buildMovedReply(email: SavedEmail, replySubject: string) {
  const { target: to, cc, bcc, body: text, written, attachments, withSignature } = email;
  const hasPeople = `${to}${cc}${bcc}`.trim().length > 0;
  if (!hasPeople && text.trim().length === 0 && attachments.length === 0) return undefined;
  return {
    ...EMPTY_REPLY,
    replyMode: "chosen" as const,
    people: { to, cc, bcc, subject: replySubject },
    recipients: labelRecipients({ to, cc, bcc }),
    ...(hasPeople ? { movedFromNew: true } : {}),
    id: newDraftId("reply"),
    text,
    written,
    attachments,
    withSignature,
  };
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
  const isTaken = isTied(readReply(key)) || readReply(key).setAside !== undefined;
  const isBlocked =
    isTaken ||
    isAttaching(email.id) ||
    email.original !== undefined ||
    email.mayHaveBeenSent === true;
  if (isBlocked) {
    saveEmail(email);
    return false;
  }
  const reply = buildMovedReply(email, replySubject);
  if (reply !== undefined) {
    saveReply(key, reply);
    if (isStorageRefused(key)) {
      saveReply(key, EMPTY_REPLY);
      saveEmail(email);
      return false;
    }
  }
  removeSavedEmail(email.id);
  if (isStorageRefused(EMAILS_KEY)) {
    if (reply !== undefined) saveReply(key, EMPTY_REPLY);
    saveEmail(email);
    return false;
  }
  return true;
}
