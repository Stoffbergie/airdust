import { Icon } from "../../../ui/icons/icon.tsx";
import type { PageRow } from "./pageTree.ts";

interface NotePagesInsideProps {
  readonly pages: ReadonlyArray<PageRow>;
  readonly onOpenNote: (noteId: string) => void;
}

/** Links below a page to the pages inside it. */
export function NotePagesInside({ pages, onOpenNote }: NotePagesInsideProps) {
  if (pages.length === 0) return null;
  return (
    <nav aria-label="Pages inside" className="flex flex-col gap-1.5 px-6 pb-16">
      <h2 className="mb-0.5 text-[15.5px] leading-6 font-[650] text-ink">Pages inside</h2>
      {pages.map(({ id, title }) => (
        <button
          key={id}
          type="button"
          onClick={() => onOpenNote(id)}
          className="flex cursor-pointer items-center gap-[9px] rounded-[9px] bg-soft px-3 py-2.5 text-left text-[13.5px] leading-[18px] font-medium text-ink hover:bg-soft-strong"
        >
          <Icon name="note" size="small" className="text-ink-muted" />
          <span className="min-w-0 truncate">{title || "New note"}</span>
        </button>
      ))}
    </nav>
  );
}
