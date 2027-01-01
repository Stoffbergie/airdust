import type { AgentLevel } from "@airdust/contracts";

import type { ScopedDb } from "../scoped/ScopedDb.ts";
import { ArgumentError, readChoice, readExactText, readText } from "./callArguments.ts";
import { describeDraft, describeSentMessage } from "./describeUse.ts";
import { oneLine } from "./look/plainLines.ts";
import type { Operation } from "./ScopeGuard.ts";
import { writeInTone } from "./tone/writeInTone.ts";
import { findPlaceToWrite } from "./tone/writingPlaces.ts";
import { nameFiles, readWrittenMessage } from "./writtenMessage.ts";

/** What becomes of what a connection leaves as a draft, and of what it sends without asking. */
export const WAITING = "waiting for the person";
export const GOES_OUT_SOON = "going out";
/** Why nothing goes out by itself. The draft can be that of another chat on the connection. */
export const WAITS_ALREADY =
  "A draft there is still waiting for the person, so nothing was sent. Change it with edit when it is yours, or else leave a draft";

const PROBLEMS = {
  notFound:
    "to has to be a mail address, the id of a chat, or for WhatsApp a phone number with its country code, like +27821234567",
  noWhatsApp: "Only WhatsApp takes a phone number. look accounts says whether you may use it",
  whichWhatsApp: "Say in account which WhatsApp account to write from",
  whichAccount: "Say in account which mail account to write from. look accounts gives their names",
  alreadyWaiting: "Your message there is still waiting for the person. Change that one with edit",
  alreadySent:
    "You sent exactly this there today, or the person stopped it. Nothing was sent again",
  answerGoingOut: "Your answer there is going out. Send this after it",
  noSubject: "Give the subject of the mail",
  subjectInChat: "A chat message has no subject. Leave subject out",
  tooLong: "This is too long for one message in that chat",
} as const;

/** Reads which account to write from, by its id or by its name, which several can have. */
function readAccount(scoped: ScopedDb, params: Record<string, unknown>): string | undefined {
  const name = readText(params, "account");
  const [account, ...others] = scoped.accounts.filter((one) => oneLine(one.name) === oneLine(name));
  if (account !== undefined && others.length === 0) return account.id;
  const accountIds = scoped.accounts.map(({ id }) => id);
  return readChoice(params, "account", accountIds);
}

/** What to answer when nothing goes out because the person turned sending off. */
export const SENDING_OFF = {
  ok: false,
  code: "forbidden",
  message:
    "Sending is turned off in Airdust, so nothing was sent. Leave a draft, or ask the person to turn sending on in Settings",
} as const;

const NOT_DRAFTED_THERE = {
  ok: false,
  code: "forbidden",
  message: "This connection may not write drafts there. look accounts says where it may",
} as const;

const NOT_SENT_THERE = {
  ok: false,
  code: "forbidden",
  message: "You may not send from there. Leave a draft. look accounts says where you may",
} as const;

export const MAY_DRAFT: ReadonlyArray<AgentLevel> = ["draft", "write"];
export const MAY_SEND: ReadonlyArray<AgentLevel> = ["write"];

const PHONE_NUMBER_RE = /^(?:\+|00)([1-9]\d{6,14})$/;

/** Reads the digits of a full phone number, however it is written. */
function readPhoneDigits(to: string): string | undefined {
  const dialled = to.replace("(0)", "").replaceAll(/[\s().-]/g, "");
  return PHONE_NUMBER_RE.exec(dialled)?.[1];
}

function readMessage(scoped: ScopedDb, params: Record<string, unknown>) {
  const message = readWrittenMessage(scoped, params);
  const to = readText(params, "to");
  if (to === "") throw new ArgumentError(PROBLEMS.notFound);
  const subject = readExactText(params, "subject").replace(/\s+/g, " ").trim();
  return { ...message, to, subject, accountId: readAccount(scoped, params) };
}

type NewMessage = ReturnType<typeof readMessage>;

/**
 * Has a message to a phone number go to the WhatsApp chat with it, which is opened when there is
 * none. Nothing where the connection may not write, so that it opens no chats there.
 */
async function findReceiver(
  scoped: ScopedDb,
  message: NewMessage,
  levels: ReadonlyArray<AgentLevel>,
): Promise<NewMessage | undefined> {
  const digits = readPhoneDigits(message.to);
  if (digits === undefined) return message;
  const [account, ...others] = scoped.accounts.filter(
    ({ id, source }) => source === "whatsapp" && id === (message.accountId ?? id),
  );
  if (account === undefined) throw new ArgumentError(PROBLEMS.noWhatsApp);
  if (others.length > 0) throw new ArgumentError(PROBLEMS.whichWhatsApp);
  if (!levels.includes(scoped.levelIn(account.id))) return undefined;
  if (message.subject !== "") throw new ArgumentError(PROBLEMS.subjectInChat);
  return { ...message, to: await scoped.openChatWithNumber(account.id, digits) };
}

/** Leaves a new mail or chat message waiting for the person, who sends it or not. */
export const draftMessage: Operation = async (scoped, params) => {
  const message = await findReceiver(scoped, readMessage(scoped, params), MAY_DRAFT);
  if (message === undefined) return NOT_DRAFTED_THERE;
  return writeInTone(
    findPlaceToWrite(message, scoped),
    { scoped, params, levels: MAY_DRAFT },
    (isHeld) => {
      const outcome = scoped.messages.draftMessage({ ...message, isHeld });
      if (!outcome.ok) {
        const { problem } = outcome;
        if (problem !== "notAllowedHere") throw new ArgumentError(PROBLEMS[problem]);
        return NOT_DRAFTED_THERE;
      }
      const { id, accountId, to, subject } = outcome;
      const words = scoped.messages.describeText(outcome);
      return {
        ok: true,
        data: { id, accountId, to, subject, ...words, files: nameFiles(message), state: WAITING },
        use: describeDraft(outcome),
      };
    },
  );
};

/** Sends a new mail or chat message without asking. */
export const sendMessage: Operation = async (scoped, params) => {
  const written = readMessage(scoped, params);
  if (!scoped.canSend) return SENDING_OFF;
  const message = await findReceiver(scoped, written, MAY_SEND);
  if (message === undefined) return NOT_SENT_THERE;
  return writeInTone(
    findPlaceToWrite(message, scoped),
    { scoped, params, levels: MAY_SEND, sends: "message" },
    (isHeld) => {
      const outcome = scoped.messages.sendMessage({ ...message, isHeld });
      if (!outcome.ok) {
        const { problem } = outcome;
        if (problem === "sendingOff") return SENDING_OFF;
        if (problem === "alreadyWaiting") throw new ArgumentError(WAITS_ALREADY);
        if (problem !== "notAllowedHere") throw new ArgumentError(PROBLEMS[problem]);
        return NOT_SENT_THERE;
      }
      const { id, accountId, to, subject } = outcome;
      const words = scoped.messages.describeText(outcome);
      const data = {
        id,
        accountId,
        to,
        subject,
        ...words,
        files: nameFiles(message),
        state: GOES_OUT_SOON,
      };
      return { ok: true, data, use: describeSentMessage(outcome) };
    },
  );
};
