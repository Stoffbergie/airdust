import type { SelectedKnowledgeItem } from "../lib/workspaceSlices.ts";
import { NoteDetailPane } from "./NoteDetailPane.tsx";
import { ReminderDetailPane } from "./ReminderDetailPane.tsx";

/** A note or reminder opened from outside the inbox list, such as from search. */
export function KnowledgeDetailPane({
  item,
  revision,
}: {
  readonly item: NonNullable<SelectedKnowledgeItem>;
  readonly revision: number;
}) {
  if (item.kind === "loading") return <main className="airdust-sheet-canvas" />;
  if (item.kind === "missing") {
    return (
      <main className="airdust-sheet-canvas flex min-w-0 items-center justify-center text-[13px] text-ink-muted">
        This item is no longer available.
      </main>
    );
  }
  if (item.kind === "note") return <NoteDetailPane note={item.note} revision={revision} />;
  return <ReminderDetailPane reminder={item.reminder} />;
}
