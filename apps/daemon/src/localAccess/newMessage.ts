import type { ScopedDb } from "../store/ScopedDb.ts";
import {
  ArgumentError,
  readChoice,
  readExactText,
  readMessageText,
  readText,
} from "./callArguments.ts";
import { describeDraft } from "./describeUse.ts";
import { oneLine } from "./look/plainLines.ts";
import type { Operation } from "./ScopeGuard.ts";

const PROBLEMS = {
  notFound: "to has to be a mail address, or the id of a chat",
  whichAccount: "Say in account which mail account to write from. look accounts gives their names",
  alreadyWaiting: "Your message for this chat is still waiting for the person to look at it",
  unknownRecipient:
    "The person has had no mail with this address, so only they can write to it. Check the address",
  noSubject: "Give the subject of the mail",
  subjectInChat: "A chat message has no subject. Leave subject out",
  tooLong: "This is too long for one message in Slack",
} as const;

/** Reads which account to write from, by its id or by its name, which several can have. */
function readAccount(scoped: ScopedDb, params: Record<string, unknown>): string | undefined {
  const name = readText(params, "account");
  const [account, ...others] = scoped.accounts.filter((one) => oneLine(one.name) === oneLine(name));
  if (account !== undefined && others.length === 0) return account.id;
  const accountIds = scoped.accounts.map(({ id }) => id);
  return readChoice(params, "account", accountIds);
}

/** Leaves a new mail or chat message waiting for the person, who sends it or not. */
export const draftMessage: Operation = (scoped, params) => {
  const text = readMessageText(params);
  const to = readText(params, "to");
  if (to === "") throw new ArgumentError(PROBLEMS.notFound);
  const outcome = scoped.messages.draftMessage({
    to,
    text,
    subject: readExactText(params, "subject").replace(/\s+/g, " ").trim(),
    accountId: readAccount(scoped, params),
  });
  if (!outcome.ok) {
    const { problem } = outcome;
    if (problem !== "notAllowedHere") throw new ArgumentError(PROBLEMS[problem]);
    const message = "This connection may not write drafts there. look accounts says where it may";
    return { ok: false, code: "forbidden", message };
  }
  const { id, accountId, subject } = outcome;
  const state = "waiting for the person to approve it";
  const finished = scoped.messages.finishText(outcome, text);
  const data = { id, accountId, to: outcome.to, subject, text: finished, state };
  return { ok: true, data, use: describeDraft(outcome) };
};
