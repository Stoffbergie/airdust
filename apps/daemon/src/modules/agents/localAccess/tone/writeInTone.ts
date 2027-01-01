import { type AgentLevel, LONGEST_TONE } from "@airdust/contracts";

import type { ScopedDb } from "../../scoped/ScopedDb.ts";
// @effect-diagnostics globalDate:off
import { formatLocalIso } from "../../scoped/ScopedItem.ts";
import type { WritingPlace } from "../../scoped/scopedWriting.ts";
import { ArgumentError, readText } from "../callArguments.ts";
import { oneLine } from "../look/plainLines.ts";
import type { Operation } from "../ScopeGuard.ts";
import { describeTone } from "./readTone.ts";

function readSaidTone(params: Record<string, unknown>): string | undefined {
  const words = oneLine(readText(params, "tone"));
  if (words.length > LONGEST_TONE) {
    throw new ArgumentError(`tone is too long. Keep it under ${String(LONGEST_TONE)} characters`);
  }
  return words === "" ? undefined : words;
}

interface WritingCall {
  readonly scoped: ScopedDb;
  readonly params: Record<string, unknown>;
  /** The levels that may do this. Any other is refused by the writing itself. */
  readonly levels: ReadonlyArray<AgentLevel>;
}

/**
 * Writes a message and, when it is a draft, gives a few examples of how the person writes there
 * with the answer, once in each chat of the assistant and not when it just read them. What the
 * person said about it is kept for the next time.
 */
export async function writeInTone(
  place: WritingPlace | undefined,
  { scoped, params, levels }: WritingCall,
  write: () => ReturnType<Operation>,
): Promise<Awaited<ReturnType<Operation>>> {
  const said = readSaidTone(params);
  if (place === undefined || !levels.includes(scoped.levelIn(place.accountId))) return write();
  if (said !== undefined) scoped.writing.keepTone(place, said);
  const isDraft = levels.includes("draft");
  const isHelpful = isDraft && !scoped.writing.isToneSeen(place);
  const tone = isHelpful
    ? await describeTone(place, { scoped, now: formatLocalIso(Date.now()) })
    : undefined;
  const outcome = await write();
  if (!outcome.ok || tone === undefined) return outcome;
  scoped.writing.noteToneSeen(place);
  return { ...outcome, data: { ...(outcome.data as object), tone } };
}
