import type { ReactNode } from "react";

import type { SelectedKnowledgeItem } from "../lib/workspaceSlices.ts";
import { NoteDetailPane } from "./NoteDetailPane.tsx";
import type { OpenedReminder } from "./RemindersSection.tsx";

/** A note or reminder opened from outside the inbox list, such as from search. */
export function KnowledgeDetailPane({
  item,
  revision,
  renderReminder,
  onOpenNote,
}: {
  readonly item: NonNullable<SelectedKnowledgeItem>;
  readonly revision: number;
  readonly renderReminder: (opened: OpenedReminder) => ReactNode;
  readonly onOpenNote: (noteId: string) => void;
}) {
  if (item.kind === "loading") return <main className="airdust-sheet-canvas" />;
  if (item.kind === "missing") {
    return (
      <main className="airdust-sheet-canvas flex min-w-0 items-center justify-center text-[13px] text-ink-muted">
        This item is no longer available.
      </main>
    );
  }
  if (item.kind === "note") {
    return <NoteDetailPane note={item.note} revision={revision} onOpenNote={onOpenNote} />;
  }
  return renderReminder({ reminder: item.reminder });
}
