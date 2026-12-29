import type { AccessRequestView } from "@airdust/contracts";
import { writeItemLink } from "@airdust/shared/itemLink";

import { changeMacNotes } from "../adapters/macNotes.ts";
import type { MacNote } from "../adapters/macNotifier.ts";
import { loadKept, saveKept } from "../store/NotificationState.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type AccessRequests, listAccessRequests } from "./AccessRequests.ts";

const TOLD_ID = "notification_access";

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

/** What was looked at last, kept so that a restart takes away what it left behind. */
interface Told {
  readonly isOn: boolean;
  readonly requestIds: ReadonlyArray<string>;
}

/**
 * Says so when an assistant asks for access, until the person has answered. What waits already when
 * notifications are turned on says nothing.
 */
export class AccessNotifier {
  private readonly store: StoreDb;
  private readonly isOn: () => boolean;
  private told: Told;

  constructor(options: { readonly store: StoreDb; readonly isOn: () => boolean }) {
    this.store = options.store;
    this.isOn = options.isOn;
    this.told = loadKept(options.store, TOLD_ID, { isOn: false, requestIds: [] });
  }

  /** Tells about new requests, and takes away what was told about the ones that are gone. */
  noteChange(accessRequests: AccessRequests): void {
    const before = this.told;
    const isOn = this.isOn();
    const waiting = listAccessRequests(this.store, accessRequests) ?? [];
    const requestIds = waiting.map(({ id }) => id);
    const news = waiting.filter(({ id }) => !before.requestIds.includes(id));
    const goneIds = before.requestIds.filter((id) => !isOn || !requestIds.includes(id));
    const isSame = news.length === 0 && requestIds.length === before.requestIds.length;
    if (isSame && isOn === before.isOn) return;
    this.told = { isOn, requestIds };
    saveKept(this.store, TOLD_ID, this.told);
    const post = isOn ? news.map(describeRequest) : [];
    const remove = before.isOn ? goneIds.map(readNoteId) : [];
    if (post.length > 0 || remove.length > 0) changeMacNotes({ post, remove });
  }
}
