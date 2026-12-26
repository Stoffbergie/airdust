import type { SelectedKnowledgeItem } from "../lib/workspaceSlices.ts";
import type { JumpTo } from "../lib/workspaceTypes.ts";
import { NoteDetailPane } from "./NoteDetailPane.tsx";

type NonReminderKnowledgeItem = Exclude<
  NonNullable<SelectedKnowledgeItem>,
  { readonly kind: "reminder" }
>;

/** A note opened from outside the inbox list, such as from search, or a loading/missing state. */
export function KnowledgeDetailPane({
  item,
  revision,
  onOpenNote,
  onJumpTo,
}: {
  readonly item: NonReminderKnowledgeItem;
  readonly revision: number;
  readonly onOpenNote: (noteId: string) => void;
  readonly onJumpTo: JumpTo;
}) {
  if (item.kind === "loading") return <main className="airdust-sheet-canvas" />;
  if (item.kind === "missing") {
    return (
      <main className="airdust-sheet-canvas flex min-w-0 items-center justify-center text-[13px] text-ink-muted">
        This item is no longer available.
      </main>
    );
  }
  return (
    <NoteDetailPane
      note={item.note}
      revision={revision}
      onOpenNote={onOpenNote}
      onJumpTo={onJumpTo}
    />
  );
}
