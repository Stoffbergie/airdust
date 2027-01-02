import { type HeldSend, isHeldSendId } from "../HeldSends.ts";
import type { ScopedDb } from "../scoped/ScopedDb.ts";
import { ArgumentError, type CallArguments, readText } from "./callArguments.ts";
import { draftMessage, sendMessage } from "./newMessage.ts";
import { draftReply, sendReply } from "./reply.ts";
import type { Operation } from "./ScopeGuard.ts";

const SENDS: Readonly<Record<HeldSend["kind"], Operation>> = {
  reply: sendReply,
  message: sendMessage,
};

/**
 * Sends what was held back before, with what is given now in place of what it was. It is not held
 * again.
 */
async function sendHeld(scoped: ScopedDb, id: string, given: CallArguments) {
  const held = scoped.heldSends?.find(id);
  if (held === undefined) {
    throw new ArgumentError("That message is not kept any more. Look whether it went out first");
  }
  if (held.isTaken) {
    throw new ArgumentError(
      "That message is going out or went out already. Nothing was sent again",
    );
  }
  const { id: _id, to: _to, ...changes } = given;
  if (held.kind === "message" && changes["quote"] !== undefined) {
    throw new ArgumentError("That is a new message, which answers nothing. Leave quote out");
  }
  held.isTaken = true;
  let isSent = false;
  try {
    const sending = { ...scoped, heldSends: undefined };
    const outcome = await SENDS[held.kind](sending, { ...held.params, ...changes });
    isSent = outcome.ok;
    return outcome;
  } finally {
    held.isTaken = isSent;
  }
}

function sendOrSendAgain(kind: HeldSend["kind"]): Operation {
  return (scoped, params) => {
    const id = readText(params, kind === "reply" ? "id" : "to");
    return isHeldSendId(id) ? sendHeld(scoped, id, params) : SENDS[kind](scoped, params);
  };
}

/** What leaves a message waiting for the person. */
export const MESSAGE_DRAFTS: Readonly<Record<string, Operation>> = {
  "drafts.reply": draftReply,
  "drafts.message": draftMessage,
};

/** What sends a message without the person, which takes the id of one that was held back too. */
export const MESSAGE_SENDS: Readonly<Record<string, Operation>> = {
  "replies.send": sendOrSendAgain("reply"),
  "messages.send": sendOrSendAgain("message"),
};
