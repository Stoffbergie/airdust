import type { AccessRequestView } from "@airdust/contracts";
import { writeItemLink } from "@airdust/shared/itemLink";

import { changeMacNotes } from "../adapters/macNotes.ts";
import type { MacNote } from "../adapters/macNotifier.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type AccessRequests, listAccessRequests } from "./AccessRequests.ts";

function readNoteId(requestId: string): string {
  return `access:${requestId}`;
}

/** Leaves out the reason, because anything on this Mac can ask and choose those words. */
function describeRequest({ id, agentId, name }: AccessRequestView): MacNote {
  const title = agentId === undefined ? `“${name}” wants to connect` : `${name} wants more access`;
  return {
    id: readNoteId(id),
    title,
    body: "Answer it under Agents.",
    link: writeItemLink({ source: "agents", targetId: id }),
  };
}

/** Says so when an assistant asks for access, until the person has answered. */
export class AccessNotifier {
  private readonly options: {
    readonly store: StoreDb;
    readonly isOn: () => boolean;
  };
  private toldIds: ReadonlyArray<string> = [];

  constructor(options: AccessNotifier["options"]) {
    this.options = options;
  }

  /** Tells about new requests, and takes away what was told about the ones that are gone. */
  noteChange(accessRequests: AccessRequests): void {
    const { store, isOn } = this.options;
    const waiting = isOn() ? (listAccessRequests(store, accessRequests) ?? []) : [];
    const waitingIds = waiting.map(({ id }) => id);
    const news = waiting.filter(({ id }) => !this.toldIds.includes(id));
    const goneIds = this.toldIds.filter((id) => !waitingIds.includes(id));
    this.toldIds = waitingIds;
    if (news.length === 0 && goneIds.length === 0) return;
    changeMacNotes({ post: news.map(describeRequest), remove: goneIds.map(readNoteId) });
  }
}
