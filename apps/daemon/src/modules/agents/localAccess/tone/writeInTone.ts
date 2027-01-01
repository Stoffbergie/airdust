import { type AgentLevel, LONGEST_TONE } from "@airdust/contracts";

import type { HeldSend } from "../../HeldSends.ts";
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
  /** What it is, when it goes out without the person. */
  readonly sends?: HeldSend["kind"];
}

/** Says that the person does not see a draft yet, and how to give it again. */
function describeHeld({ name }: WritingPlace, id: string, words: string) {
  const how = `You did not look up ${oneLine(name)} first. ${words}\nGive this draft again with edit, in the way the person writes. They see it then`;
  return { id, state: "not shown to the person yet", how };
}

/** Says that a message did not go out, and how to send it after all. */
function describeHeldSend({ name }: WritingPlace, id: string, words: string) {
  const how = `You did not look up ${oneLine(name)} first. ${words}\nSend it again with send and only this id and the text, in the way the person writes. It goes out then`;
  return { id, state: "nothing was sent yet", how };
}

/**
 * Writes a message. One to somebody that this chat of the assistant did not look at is held back
 * once, with a few of the person's own messages there. What the person said about it is kept for
 * the next time. What goes out without the person is held only in a chat of the assistant that is
 * known, as others cannot show that they looked.
 */
export async function writeInTone(
  place: WritingPlace | undefined,
  { scoped, params, levels, sends }: WritingCall,
  write: (isHeld: boolean) => ReturnType<Operation>,
): Promise<Awaited<ReturnType<Operation>>> {
  const said = readSaidTone(params);
  if (place === undefined || !levels.includes(scoped.levelIn(place.accountId))) {
    return write(false);
  }
  if (said !== undefined) scoped.writing.keepTone(place, said);
  const canHold = sends === undefined || scoped.heldSends !== undefined;
  if (!canHold || scoped.writing.isToneSeen(place)) return write(false);
  const words = await describeTone(place, { scoped, now: formatLocalIso(Date.now()) });
  if (words === undefined) return write(false);
  const outcome = await write(true);
  if (!outcome.ok) return outcome;
  scoped.writing.noteToneSeen(place);
  if (sends !== undefined && scoped.heldSends !== undefined) {
    const { tone: _keptAlready, ...message } = params;
    const id = scoped.heldSends.hold({ kind: sends, params: message });
    return { ok: true, data: describeHeldSend(place, id, words) };
  }
  const { id } = outcome.data as { readonly id: string };
  if (!scoped.messages.isHeld(id)) return outcome;
  return { ...outcome, data: describeHeld(place, id, words) };
}
