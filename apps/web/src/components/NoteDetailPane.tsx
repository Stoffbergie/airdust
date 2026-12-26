import { toast } from "@ui-sdk/react/toast";
import { SquareArrowOutUpRight } from "lucide-react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { NoteSummaryView } from "../lib/workspaceTypes.ts";
import { NoteReader } from "./NoteReader.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

function openInNotes(noteId: string): void {
  callDaemonRpc("notes.openInNotes", { id: noteId }).catch((error: unknown) => {
    toast(error instanceof Error ? error.message : "Apple Notes could not be opened.");
  });
}

/** Reads one note in full, with a way to open it in Apple Notes. */
export function NoteDetailPane({
  note,
  revision,
}: {
  readonly note: NoteSummaryView | undefined;
  readonly revision: number;
}) {
  if (note === undefined) {
    return (
      <main className="airdust-sheet-canvas flex min-w-0 items-center justify-center px-8 text-[13px] text-ink-muted">
        Select a note
      </main>
    );
  }
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center gap-2 border-b border-hairline pr-[18px] pl-6">
        <IconTooltip label={note.folderName}>
          <SourceBrandIcon kind="notes" size={18} />
        </IconTooltip>
        <h2 className="min-w-0 flex-1 truncate text-[16px] leading-[22px] font-[650] tracking-[-0.012em] text-ink">
          {note.title}
        </h2>
        <IconTooltip label="Open in Notes">
          <button
            type="button"
            aria-label="Open in Notes"
            onClick={() => openInNotes(note.id)}
            className="airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] text-ink-muted hover:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] hover:text-ink"
          >
            <SquareArrowOutUpRight size={16} strokeWidth={1.7} />
          </button>
        </IconTooltip>
      </header>
      <div key={note.id} className="min-h-0 flex-1 overflow-y-auto">
        <NoteReader note={note} revision={revision} />
      </div>
    </main>
  );
}
