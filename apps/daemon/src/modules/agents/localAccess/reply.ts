import type { ScopedDb } from "../scoped/ScopedDb.ts";
import { type CallArguments, readId, readSwitch } from "./callArguments.ts";
import { describeDraft, describeReply } from "./describeUse.ts";
import {
  GOES_OUT_SOON,
  MAY_DRAFT,
  MAY_SEND,
  SENDING_OFF,
  WAITING,
  WAITS_ALREADY,
} from "./newMessage.ts";
import type { Operation } from "./ScopeGuard.ts";
import { writeInTone } from "./tone/writeInTone.ts";
import { findPlaceToAnswer } from "./tone/writingPlaces.ts";
import { nameFiles, readWrittenMessage } from "./writtenMessage.ts";

const invalid = (message: string) => ({ ok: false, code: "invalid", message }) as const;

const DRAFT_PROBLEMS = {
  notFound: { ok: false, code: "notFound", message: "Nothing with that id can be answered" },
  unknownMessage: {
    ok: false,
    code: "notFound",
    message:
      "This id does not say which message you mean. For mail, search again and use its new id. In a channel, use the id of a message that somebody else wrote. In the chat the person has with themselves, they have to write something first",
  },
  notAllowedHere: {
    ok: false,
    code: "forbidden",
    message: "You may only read this account. Ask for more with request_access (airdust ask)",
  },
  alreadyWaiting: invalid(
    "Your draft for this conversation is still waiting for the person to look at it. Change that one with edit",
  ),
  alreadyAnswered: invalid(
    "This message has an answer already or is not the last one of its conversation, so an answer is only possible as a draft",
  ),
  noRecipient: invalid("This mail has no address to answer"),
  incomplete: invalid(
    "Apple Mail has not loaded all of this mail, so who to answer is not certain. Leave a draft",
  ),
  tooLong: invalid("This is too long for one message in that chat"),
  cannotQuote: invalid(
    "quote only works for one message in a WhatsApp or Teams chat, by the id of that message. Leave quote out",
  ),
} as const;

const SEND_PROBLEMS = {
  ...DRAFT_PROBLEMS,
  notAllowedHere: {
    ok: false,
    code: "forbidden",
    message:
      "You may not send from this account. Leave a draft, or ask with request_access (airdust ask)",
  },
  alreadyWaiting: invalid(WAITS_ALREADY),
  sendingOff: SENDING_OFF,
} as const;

function describeLostQuote({ lacksQuote }: { readonly lacksQuote?: boolean | undefined }) {
  return lacksQuote === true
    ? "WhatsApp cannot quote this message, so it goes out without"
    : undefined;
}

function readReply(scoped: ScopedDb, params: CallArguments) {
  return { ...readWrittenMessage(scoped, params), isQuoted: readSwitch(params, "quote") };
}

/** Sends an answer without asking, after the time to stop it. */
export const sendReply: Operation = async (scoped, params) => {
  const id = readId(params, "the message to answer");
  const message = readReply(scoped, params);
  if (!scoped.canSend) return SENDING_OFF;
  return writeInTone(
    findPlaceToAnswer(id, scoped),
    { scoped, params, levels: MAY_SEND, sends: "reply" },
    (isHeld) => {
      const outcome = scoped.messages.sendReply(id, { ...message, isHeld });
      if (!outcome.ok) return SEND_PROBLEMS[outcome.problem];
      const { accountId, to, subject } = outcome;
      const data = {
        id: outcome.id,
        accountId,
        to,
        subject,
        ...scoped.messages.describeText(outcome),
        files: nameFiles(message),
        state: GOES_OUT_SOON,
      };
      return { ok: true, data, use: describeReply(outcome), note: describeLostQuote(outcome) };
    },
  );
};

/** Leaves an answer waiting for the person, who sends it or not. */
export const draftReply: Operation = async (scoped, params) => {
  const id = readId(params, "the message to answer");
  const message = readReply(scoped, params);
  return writeInTone(
    findPlaceToAnswer(id, scoped),
    { scoped, params, levels: MAY_DRAFT },
    (isHeld) => {
      const outcome = scoped.messages.draftReply(id, { ...message, isHeld });
      if (!outcome.ok) return DRAFT_PROBLEMS[outcome.problem];
      const { accountId, to, subject } = outcome;
      const data = {
        id: outcome.id,
        accountId,
        to,
        subject,
        ...scoped.messages.describeText(outcome),
        files: nameFiles(message),
        state: WAITING,
      };
      return { ok: true, data, use: describeDraft(outcome), note: describeLostQuote(outcome) };
    },
  );
};
