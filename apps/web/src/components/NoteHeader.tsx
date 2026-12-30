import { FileText, Flag } from "lucide-react";
import type { ReactNode } from "react";

import { flagNote } from "../lib/notes/noteActions.ts";
import type { NoteSummaryView } from "../lib/workspaceTypes.ts";
import { AgentCopyButton } from "./AgentCopyButton.tsx";
import { HeaderWords } from "./ui/header-words.tsx";
import { ICON_BUTTON, IconButton } from "./ui/icon-button.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

interface NoteHeaderProps {
  readonly note: NoteSummaryView;
  readonly title: ReactNode;
  /** Buttons that do something with the text, before the flag. */
  readonly actions: ReactNode;
  readonly deletion?: ReactNode;
}

/** The bar above a note: its name, and what can be done with the whole note. */
export function NoteHeader({ note, title, actions, deletion }: NoteHeaderProps) {
  const { isFlagged } = note;
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2 border-b border-hairline pr-[18px] pl-6">
      <IconTooltip label={note.folderName}>
        {note.isOwn ? (
          <FileText size={18} strokeWidth={1.6} className="text-ink-muted" />
        ) : (
          <SourceBrandIcon kind="notes" size={18} />
        )}
      </IconTooltip>
      <div className="flex min-w-[120px] flex-1 items-center gap-2">{title}</div>
      <HeaderWords page={note.id} />
      <div className="flex shrink-0 items-center gap-0.5">
        {actions}
        {!note.locked && (
          <AgentCopyButton id={note.id} className={`${ICON_BUTTON} text-[var(--toolbar-icon)]`} />
        )}
        <span className="mx-1.5 h-[18px] w-px bg-hairline-strong" />
        <IconButton
          label={isFlagged ? "Remove flag" : "Flag"}
          isPressed={isFlagged}
          onClick={() => flagNote(note.id, !isFlagged)}
        >
          <Flag
            size={17}
            strokeWidth={1.6}
            className={isFlagged ? "fill-current text-flag" : undefined}
          />
        </IconButton>
        {deletion}
      </div>
    </header>
  );
}
