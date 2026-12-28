// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { EventKitExportedEvent } from "./eventKitBridge.ts";

/** Enough for a new version on every pass between two long reads, also when one of those fails. */
const MAX_SEEN_VERSIONS = 64;

/** What was last stored for an event, and the latest versions of it that Apple Calendar has listed. */
export interface AppliedEvent {
  /** Nothing when the event has to be stored again. */
  readonly print: string | undefined;
  readonly seen: ReadonlySet<string>;
}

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

/**
 * Picks the copy to store of an event that is listed twice: the one with news, or else the stored
 * one.
 */
export function keepOneCopyEach(
  entries: ReturnType<typeof assignRowIds>,
  applied: ReadonlyMap<string, AppliedEvent>,
) {
  const copies = Map.groupBy(entries, (entry) => entry.id);
  return [...copies].flatMap(([id, listed]) => {
    const known = applied.get(id);
    const news = listed.findLast((entry) => known?.seen.has(entry.print) !== true);
    const stored = listed.find((entry) => entry.print === known?.print);
    const chosen = news ?? stored ?? listed.at(-1);
    if (chosen === undefined) return [];
    const versions = new Set([...listed.map((entry) => entry.print), ...(known?.seen ?? [])]);
    return [{ ...chosen, seen: new Set([...versions].slice(0, MAX_SEEN_VERSIONS)) }];
  });
}
