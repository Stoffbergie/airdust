import type { AgentLevel } from "@airdust/contracts";

import type { ScopedDb } from "../../store/ScopedDb.ts";
// @effect-diagnostics globalDate:off
import { formatLocalIso } from "../../store/ScopedItem.ts";
import type { WritingPlace } from "../../store/scopedWriting.ts";
import { ArgumentError, readText } from "../callArguments.ts";
import { oneLine } from "../look/plainLines.ts";
import type { Operation } from "../ScopeGuard.ts";
import { askForTone, readTone, summarizeTone } from "./readTone.ts";

const LONGEST_TONE = 300;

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
  /** The levels that may do this. Any other is refused by the writing itself, without a question. */
  readonly levels: ReadonlyArray<AgentLevel>;
}

/**
 * Has a message only be written once it can be told how the person writes to whom it is for, and
 * says with the answer how it should read. What the person said about it is kept for the next
 * time.
 */
export async function writeInTone(
  place: WritingPlace | undefined,
  { scoped, params, levels }: WritingCall,
  write: () => ReturnType<Operation>,
): Promise<Awaited<ReturnType<Operation>>> {
  const said = readSaidTone(params);
  if (place === undefined || !levels.includes(scoped.levelIn(place.accountId))) return write();
  const tone = await readTone(place, { scoped, now: formatLocalIso(Date.now()) });
  if (tone.state === "unknown" && said === undefined) {
    return { ok: false, code: "invalid", message: askForTone(place) };
  }
  if (said !== undefined && tone.state !== "known") scoped.writing.keepTone(place, said);
  const outcome = await write();
  if (!outcome.ok) return outcome;
  return {
    ...outcome,
    data: { ...(outcome.data as object), tone: summarizeTone(tone, levels.includes("draft")) },
  };
}
