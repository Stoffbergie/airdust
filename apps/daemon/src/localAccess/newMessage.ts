import type { ScopedDb } from "../store/ScopedDb.ts";
import { ArgumentError, readChoice, readExactText, readText } from "./callArguments.ts";
import { describeDraft, describeSentMessage } from "./describeUse.ts";
import { oneLine } from "./look/plainLines.ts";
import type { Operation } from "./ScopeGuard.ts";
import { nameFiles, readWrittenMessage } from "./writtenMessage.ts";

/** What becomes of what a connection sends without asking. */
export const GOES_OUT_SOON = "goes out in one minute, unless the person or you stop it";

const PROBLEMS = {
  notFound: "to has to be a mail address, or the id of a chat",
  whichAccount: "Say in account which mail account to write from. look accounts gives their names",
  alreadyWaiting:
    "Your message there is still waiting for the person to look at it. Change that one with edit",
  alreadySent:
    "You sent exactly this there today, or the person stopped it. Nothing was sent again",
  answerGoingOut: "Your answer there goes out within a minute. Send this after it",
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

function readMessage(scoped: ScopedDb, params: Record<string, unknown>) {
  const message = readWrittenMessage(scoped, params);
  const to = readText(params, "to");
  if (to === "") throw new ArgumentError(PROBLEMS.notFound);
  const subject = readExactText(params, "subject").replace(/\s+/g, " ").trim();
  return { ...message, to, subject, accountId: readAccount(scoped, params) };
}

/** Leaves a new mail or chat message waiting for the person, who sends it or not. */
export const draftMessage: Operation = (scoped, params) => {
  const message = readMessage(scoped, params);
  const outcome = scoped.messages.draftMessage(message);
  if (!outcome.ok) {
    const { problem } = outcome;
    if (problem !== "notAllowedHere") throw new ArgumentError(PROBLEMS[problem]);
    const reason = "This connection may not write drafts there. look accounts says where it may";
    return { ok: false, code: "forbidden", message: reason };
  }
  const { id, accountId, to, subject } = outcome;
  const state = "waiting for the person to approve it";
  const words = scoped.messages.describeText(outcome);
  return {
    ok: true,
    data: { id, accountId, to, subject, ...words, files: nameFiles(message), state },
    use: describeDraft(outcome),
  };
};

/** Sends a new mail or chat message without asking, after the time to stop it. */
export const sendMessage: Operation = (scoped, params) => {
  const message = readMessage(scoped, params);
  const outcome = scoped.messages.sendMessage(message);
  if (!outcome.ok) {
    const { problem } = outcome;
    if (problem === "sendingOff") return SENDING_OFF;
    if (problem !== "notAllowedHere") throw new ArgumentError(PROBLEMS[problem]);
    const reason = "You may not send from there. Leave a draft. look accounts says where you may";
    return { ok: false, code: "forbidden", message: reason };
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
};
