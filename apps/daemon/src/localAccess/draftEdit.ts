import type { DraftEdit, DraftEditOutcome, WaitingDraft } from "../store/AgentDraftEdit.ts";
import type { ScopedDb } from "../store/ScopedDb.ts";
import {
  ArgumentError,
  type CallArguments,
  readFileIds,
  readId,
  readMessageText,
} from "./callArguments.ts";
import { describeChangedDraft } from "./describeUse.ts";
import { has, readEventEdit, readLine } from "./eventChange.ts";
import { describeEvent } from "./newEvent.ts";
import { NOT_YOURS, showOwnMessage, withdrawOwnMessage } from "./ownMessages.ts";
import type { Operation } from "./ScopeGuard.ts";
import { nameFiles } from "./writtenMessage.ts";

const EDITABLE = ["text", "files", "subject", "start", "end", "place"];

const refuse = (code: "invalid" | "forbidden", message: string) =>
  ({ ok: false, code, message }) as const;

function refuseArguments(params: CallArguments, keys: ReadonlyArray<string>, reason: string) {
  const given = keys.filter((key) => has(params, key));
  if (given.length > 0) throw new ArgumentError(`${given.join(", ")} cannot change. ${reason}`);
}

function readMessageEdit(
  scoped: ScopedDb,
  params: CallArguments,
  { kind, isReply }: WaitingDraft,
): DraftEdit {
  refuseArguments(params, ["start", "end", "place"], "Only an event has times and a place");
  if (kind === "chat") refuseArguments(params, ["subject"], "A chat message has no subject");
  if (isReply) refuseArguments(params, ["subject"], "An answer keeps the subject of its mail");
  const subject = has(params, "subject") ? readLine(params, "subject") : undefined;
  if (subject === "") throw new ArgumentError("A mail cannot be without a subject");
  return {
    message: has(params, "text") ? readMessageText(params) : undefined,
    files: has(params, "files") ? scoped.messages.findFiles(readFileIds(params)) : undefined,
    subject,
  };
}

function readEdit(scoped: ScopedDb, params: CallArguments, draft: WaitingDraft): DraftEdit {
  if (draft.isReaction) {
    throw new ArgumentError("A reaction cannot be changed. Take it back with withdraw");
  }
  if (!EDITABLE.some((key) => has(params, key))) {
    throw new ArgumentError("Give what to change, like the whole new text");
  }
  if (draft.event === undefined) return readMessageEdit(scoped, params, draft);
  refuseArguments(params, ["files"], "An event has no files");
  return readEventEdit(params, { ...draft.event, title: draft.subject, notes: draft.text });
}

function describeProblem(outcome: Extract<DraftEditOutcome, { readonly ok: false }>) {
  if (outcome.problem !== "changedByPerson") {
    return outcome.problem === "tooLong"
      ? refuse("invalid", "This is too long for one message in that chat")
      : refuse("forbidden", "You may not write drafts there any more");
  }
  return refuse(
    "invalid",
    `Nothing was changed, because the person changed this text themselves. Keep what they wrote, and edit again with the whole text. It says now:\n\n${outcome.text}`,
  );
}

function describeDraftNow(scoped: ScopedDb, draft: WaitingDraft) {
  const { accountId, event, text, channelId, files } = draft;
  if (event === undefined) {
    return {
      text: scoped.messages.finishText({ accountId, channelId, text }),
      files: nameFiles({ text, files }),
    };
  }
  const name = scoped.accounts.find(({ id }) => id === accountId)?.name ?? "";
  return { ...describeEvent({ name }, { event }), notes: text };
}

/** Changes a draft of this connection that still waits. Only what is given changes. */
export const editDraft: Operation = (scoped, params) => {
  const found = scoped.messages.findWaiting(readId(params, "the draft to change"));
  if (found === undefined) return NOT_YOURS;
  if (found === "notWaiting") {
    return refuse(
      "invalid",
      "Only a draft that waits for approval can be changed. status says what became of this one",
    );
  }
  const outcome = scoped.messages.edit(found, readEdit(scoped, params, found));
  if (!outcome.ok) return describeProblem(outcome);
  const { draft } = outcome;
  const { id, accountId, subject } = draft;
  const state = "changed, and waiting for the person to approve it";
  return {
    ok: true,
    data: { id, accountId, subject, ...describeDraftNow(scoped, draft), state },
    use: describeChangedDraft(draft),
  };
};

/** What a connection can always do with what it wrote itself, also when it may write no more. */
export const OWN_OPERATIONS: Readonly<Record<string, Operation>> = {
  "messages.status": showOwnMessage,
  "messages.withdraw": withdrawOwnMessage,
};
