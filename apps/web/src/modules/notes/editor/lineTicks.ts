import type { NoteBlock } from "@airdust/contracts";
import { spansToText } from "@airdust/shared/notes/noteText";

import { readReminderSpanId } from "./noteFormatting.ts";

/** A checklist line with a reminder that was ticked, or whose tick was taken away. */
export interface LineTick {
  readonly reminderId: string;
  readonly isDone: boolean;
}

/** Finds the reminder of a checklist line. */
export function readReminderId({ kind, spans }: NoteBlock): string | undefined {
  return kind === "check" ? spans.map(readReminderSpanId).find(Boolean) : undefined;
}

/** Reads the words of a line. */
export function readLineText({ spans }: NoteBlock): string {
  return spansToText(spans).trim();
}

/** Whether a line is something to do that has no time yet. */
export function isLineWithoutTime(block: NoteBlock | undefined): block is NoteBlock {
  return (
    block?.kind === "check" &&
    block.isDone !== true &&
    readReminderId(block) === undefined &&
    readLineText(block) !== ""
  );
}

/** Lists the ticks that changed on lines with a reminder. */
export function listChangedTicks(
  before: ReadonlyArray<NoteBlock>,
  after: ReadonlyArray<NoteBlock>,
): ReadonlyArray<LineTick> {
  const earlier = new Map(before.map((block) => [block.id, block]));
  return after.flatMap((block) => {
    const old = earlier.get(block.id);
    if (old === undefined || old === block) return [];
    const isDone = block.isDone === true;
    const reminderId = readReminderId(block);
    const isChanged = reminderId === readReminderId(old) && isDone !== (old.isDone === true);
    return reminderId === undefined || !isChanged ? [] : [{ reminderId, isDone }];
  });
}
