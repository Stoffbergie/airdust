import type { ScopedDb } from "../scoped/ScopedDb.ts";
import type { AgentText } from "../store/drafts/agentDraftRow.ts";
import { type CallArguments, readFileIds, readMessageText } from "./callArguments.ts";

/** Reads what a connection wrote, with the files it handed over before. */
export function readWrittenMessage(scoped: ScopedDb, params: CallArguments): AgentText {
  return { ...readMessageText(params), files: scoped.messages.findFiles(readFileIds(params)) };
}

/** Names the files that go with a message, or nothing when there are none. */
export function nameFiles({ files = [] }: AgentText): ReadonlyArray<string> | undefined {
  return files.length > 0 ? files.map(({ name }) => name) : undefined;
}
