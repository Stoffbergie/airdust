import {
  ArgumentError,
  readChoice,
  readExactText,
  readMessageText,
  readText,
} from "./callArguments.ts";
import { describeDraft } from "./describeUse.ts";
import type { Operation } from "./ScopeGuard.ts";

const PROBLEMS = {
  notFound: "to has to be a mail address, or the id of a chat that chats_list gives",
  whichAccount: "Say in account which mail account to write from. whoami gives their ids",
  alreadyWaiting: "Your message for this chat is still waiting for the person to look at it",
  unknownRecipient:
    "The person has had no mail with this address, so only they can write to it. Check the address with person",
  noSubject: "Give the subject of the mail",
  subjectInChat: "A chat message has no subject. Leave subject out",
  tooLong: "This is too long for one message in Slack",
} as const;

/** Leaves a new mail or chat message waiting for the person, who sends it or not. */
export const draftMessage: Operation = (scoped, params) => {
  const text = readMessageText(params);
  const to = readText(params, "to");
  if (to === "") throw new ArgumentError(PROBLEMS.notFound);
  const accountIds = scoped.accounts.map(({ id }) => id);
  const outcome = scoped.messages.draftMessage({
    to,
    text,
    subject: readExactText(params, "subject").replace(/\s+/g, " ").trim(),
    accountId: readChoice(params, "account", accountIds),
  });
  if (!outcome.ok) {
    const { problem } = outcome;
    if (problem !== "notAllowedHere") throw new ArgumentError(PROBLEMS[problem]);
    const message = "This connection may not write drafts there. whoami says where it may";
    return { ok: false, code: "forbidden", message };
  }
  const { id, accountId, subject } = outcome;
  const state = "waiting for the person to approve it";
  const finished = scoped.messages.finishText(outcome, text);
  const data = { id, accountId, to: outcome.to, subject, text: finished, state };
  return { ok: true, data, use: describeDraft(outcome) };
};
