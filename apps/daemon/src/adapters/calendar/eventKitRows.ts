// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { EventKitExportedEvent } from "./eventKitBridge.ts";

export function fingerprint(value: unknown): string {
  return NodeCrypto.hash("sha1", JSON.stringify(value), "base64");
}

export function toEventRowId(ev: EventKitExportedEvent): string {
  return `ek-${ev.providerEventId}-${ev.occurrenceKey}`;
}

/** Gives every event its row. A copy of the same event in a second calendar gets one of its own. */
export function assignRowIds(
  owners: Map<string, string>,
  events: ReadonlyArray<EventKitExportedEvent>,
) {
  return events.map((ev) => {
    const sharedId = toEventRowId(ev);
    const ownId = `${sharedId}@${ev.accountId}`;
    const isShared = (owners.get(sharedId) ?? ev.accountId) !== ev.accountId;
    const id = isShared || owners.has(ownId) ? ownId : sharedId;
    owners.set(id, ev.accountId);
    return { ev, id, print: fingerprint(ev) };
  });
}

/** Apple Calendar can list an event twice with different details. The stored copy stays, if listed. */
export function keepOneCopyEach(
  entries: ReturnType<typeof assignRowIds>,
  applied: ReadonlyMap<string, string>,
) {
  const chosen = new Map<string, (typeof entries)[number]>();
  for (const entry of entries) {
    const earlier = chosen.get(entry.id);
    const isEarlierStored = earlier !== undefined && earlier.print === applied.get(entry.id);
    if (!isEarlierStored) chosen.set(entry.id, entry);
  }
  return [...chosen.values()];
}
