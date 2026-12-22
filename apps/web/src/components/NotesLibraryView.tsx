import { Lock, Search } from "lucide-react";
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { NoteSummaryView } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { NoteDetailPane } from "./NoteDetailPane.tsx";

interface NotesLibraryViewProps {
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

function useNoteSearchIds(
  query: string,
  notes: ReadonlyArray<NoteSummaryView>,
): ReadonlySet<string> | null {
  const trimmed = query.trim();
  const [matched, setMatched] = useState<{
    readonly q: string;
    readonly notes: ReadonlyArray<NoteSummaryView>;
    readonly ids: ReadonlySet<string>;
  } | null>(null);
  useEffect(() => {
    if (trimmed.length === 0) return;
    let active = true;
    void callDaemonRpc<ReadonlyArray<string>>("notes.search", { query: trimmed })
      .then((ids) => {
        if (active) setMatched({ q: trimmed, notes, ids: new Set(ids) });
      })
      .catch(() => {
        void 0;
      });
    return () => {
      active = false;
    };
  }, [trimmed, notes]);
  return trimmed.length > 0 && matched?.q === trimmed ? matched.ids : null;
}

/** Two-pane read-only Apple Notes browser shown when Notes placement is set to sidebar. */
export function NotesLibraryView({ notes, onOpenSearch, onOpenCompose }: NotesLibraryViewProps) {
  const [pickedFolder, setPickedFolder] = useState<string>("All");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const folders = ["All", ...Array.from(new Set(notes.map((n) => n.folderName))).sort()];
  const folderFilter = folders.includes(pickedFolder) ? pickedFolder : "All";
  const remoteMatchIds = useNoteSearchIds(query, notes);
  const q = query.trim().toLowerCase();
  const visible = notes.filter((note) => {
    if (folderFilter !== "All" && note.folderName !== folderFilter) return false;
    if (q.length === 0) return true;
    if (remoteMatchIds !== null) return remoteMatchIds.has(note.id);
    return (
      note.title.toLowerCase().includes(q) ||
      note.snippet.toLowerCase().includes(q) ||
      note.folderName.toLowerCase().includes(q)
    );
  });
  const activeNote = visible.find((n) => n.id === selectedId) ?? visible[0];

  return (
    <>
      <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
        <ListHeaderBar title="Notes" onOpenSearch={onOpenSearch} onOpenCompose={onOpenCompose} />
        <div className="border-b border-hairline px-3 py-2">
          <label className="flex items-center gap-2 rounded-[7px] border border-hairline bg-[var(--sheet-canvas)] px-2.5 py-1.5 text-[12.5px] text-ink-muted focus-within:border-accent">
            <Search size={13} className="shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter notes…"
              className="w-full bg-transparent text-ink outline-none placeholder:text-ink-muted"
            />
          </label>
          {folders.length > 2 && (
            <div className="mt-2 flex flex-nowrap gap-1 overflow-x-auto pb-0.5">
              {folders.map((folder) => (
                <button
                  key={folder}
                  type="button"
                  onClick={() => setPickedFolder(folder)}
                  className={`shrink-0 cursor-pointer rounded-[6px] px-2 py-0.5 text-[11.5px] font-medium ${
                    folderFilter === folder
                      ? "bg-surface-selected text-ink"
                      : "text-ink-muted hover:bg-surface-hover hover:text-ink"
                  }`}
                >
                  {folder}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2">
          {visible.length === 0 ? (
            <div className="px-3 py-4 text-[12.5px] text-ink-muted">No matching notes.</div>
          ) : (
            visible.map((note) => {
              const isSelected = activeNote?.id === note.id;
              return (
                <button
                  key={note.id}
                  type="button"
                  aria-label={note.title}
                  onClick={() => setSelectedId(note.id)}
                  className={`flex w-full shrink-0 cursor-pointer flex-col rounded-[8px] px-2.5 py-2 text-left transition-colors [contain-intrinsic-size:auto_54px] [content-visibility:auto] ${
                    isSelected ? "bg-surface-selected" : "hover:bg-surface-hover"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-[13.5px] font-medium text-ink">
                      {note.locked && <Lock size={11.5} className="shrink-0 text-ink-muted" />}
                      <span className="truncate">{note.title}</span>
                    </span>
                    <span className="shrink-0 text-[11.5px] text-ink-muted tabular-nums">
                      {note.updatedTime}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-2 text-[12px] text-ink-muted">
                    <span className="truncate">{note.snippet || note.folderName}</span>
                    <span className="shrink-0 text-[11px]">{note.folderName}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>
      <NoteDetailPane note={activeNote} />
    </>
  );
}
