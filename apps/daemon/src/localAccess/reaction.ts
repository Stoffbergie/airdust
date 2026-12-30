import type { DraftReactionOutcome } from "../store/AgentReactionDraft.ts";
import { ArgumentError, readId, readSwitch, readText } from "./callArguments.ts";
import { describeDraft, describeSentReaction } from "./describeUse.ts";
import { GOES_OUT_SOON, SENDING_OFF } from "./newMessage.ts";
import type { Operation } from "./ScopeGuard.ts";

const PROBLEMS = {
  unsupported: "Reactions work in Slack and Teams, not in WhatsApp",
  unknownEmoji:
    "There is no such emoji there. Use one sign, or a name as open shows it, such as :tada:. One the workspace just made can take half an hour to be known, and in Teams one your company made has to be a reaction somewhere first",
  alreadyThere: "That reaction is there already",
  notYours: "You have no such reaction there. You can only take back one you put there yourself",
  alreadyWaiting:
    "You asked for that already. It waits for the person, or goes out within a minute",
  wasStopped: "This was stopped before it went out, so it is not sent again. Leave it for approval",
} as const;

function readReaction(params: Record<string, unknown>) {
  const itemId = readId(params, "the message to react to");
  const emoji = readText(params, "emoji");
  if (emoji === "") throw new ArgumentError("Give the emoji, such as 👍 or :tada:");
  return { itemId, emoji, isOn: !readSwitch(params, "remove") };
}

function refuse(problem: Extract<DraftReactionOutcome, { readonly ok: false }>["problem"]) {
  if (problem === "notFound") {
    const message =
      "No chat message has that id. Open the chat and use the id of the message itself, not of the chat";
    return { ok: false, code: "notFound", message } as const;
  }
  if (problem === "notAllowedHere") {
    const message =
      "You may not do that in this account. Ask for more with request_access (airdust ask)";
    return { ok: false, code: "forbidden", message } as const;
  }
  return { ok: false, code: "invalid", message: PROBLEMS[problem] } as const;
}

/** Leaves a reaction, or taking one back, waiting for the person. */
export const draftReaction: Operation = (scoped, params) => {
  const reaction = readReaction(params);
  const outcome = scoped.messages.draftReaction(reaction);
  if (!outcome.ok) return refuse(outcome.problem);
  const { id, accountId, to, emoji } = outcome;
  const state = "waiting for the person to approve it";
  const data = { id, accountId, to, emoji, remove: !reaction.isOn, state };
  return { ok: true, data, use: describeDraft(outcome) };
};

/** Reacts, or takes a reaction back, without asking, after the time to stop it. */
export const sendReaction: Operation = (scoped, params) => {
  const reaction = readReaction(params);
  const outcome = scoped.messages.sendReaction(reaction);
  if (!outcome.ok) {
    return outcome.problem === "sendingOff" ? SENDING_OFF : refuse(outcome.problem);
  }
  const { id, accountId, to, emoji } = outcome;
  const data = { id, accountId, to, emoji, remove: !reaction.isOn, state: GOES_OUT_SOON };
  return { ok: true, data, use: describeSentReaction(outcome) };
};
