import type { PageRow } from "../lib/notes/pageTree.ts";

interface NotePathProps {
  readonly pages: ReadonlyArray<PageRow>;
  readonly onOpenNote: (noteId: string) => void;
}

/** The pages that a page is inside of, each of them a way back. */
export function NotePath({ pages, onOpenNote }: NotePathProps) {
  return pages.map(({ id, title }) => (
    <span key={id} className="flex min-w-0 items-center gap-1.5 text-[13px] text-ink-muted">
      <button
        type="button"
        onClick={() => onOpenNote(id)}
        className="max-w-[140px] cursor-pointer truncate rounded-[6px] px-1 py-0.5 hover:bg-soft hover:text-ink"
      >
        {title || "New note"}
      </button>
      <span aria-hidden>/</span>
    </span>
  ));
}
