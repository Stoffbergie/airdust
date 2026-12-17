import { CheckSquare, FileText, Lock, Search } from "lucide-react";
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { NoteSummaryView } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";

interface NotesLibraryViewProps {
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

function NoteDetailReader({
  note,
  fullBody,
}: {
  readonly note: NoteSummaryView | undefined;
  readonly fullBody: string | null;
}) {
  if (note === undefined) {
    return (
      <main className="airdust-sheet-canvas flex min-w-0 flex-col items-center justify-center px-8 text-center">
        <FileText size={24} className="text-ink-muted" />
        <div className="mt-2 text-[14px] font-semibold text-ink">Select a note</div>
        <p className="mt-1 max-w-[36ch] text-[12.5px] text-ink-muted">
          Notes indexed read-only from Apple Notes appear here and in global search.
        </p>
      </main>
    );
  }
  const body = fullBody !== null && fullBody.length > 0 ? fullBody : note.bodyText || note.snippet;
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-[740px] px-10 py-8">
        <div className="flex flex-wrap items-center gap-2 text-[12px] font-medium text-ink-muted">
          <span>Apple Notes</span>
          <span>·</span>
          <span>{note.folderName}</span>
          <span>·</span>
          <span className="tabular-nums">{note.updatedTime}</span>
          {note.checklistTotal > 0 && (
            <span className="inline-flex items-center gap-1 rounded-[5px] bg-surface-subtle px-1.5 py-0.5 text-[11px] text-ink-secondary tabular-nums">
              <CheckSquare size={11} />
              {String(note.checklistDone)}/{String(note.checklistTotal)}
            </span>
          )}
        </div>
        <h1 className="mt-2 text-[24px] leading-8 font-[650] tracking-[-0.025em] text-ink">
          {note.title}
        </h1>
        {note.locked ? (
          <div className="mt-5 inline-flex items-center gap-2 rounded-[9px] border border-hairline bg-surface-subtle px-3.5 py-2.5 text-[13px] text-ink-secondary">
            <Lock size={14} className="text-ink-muted" />
            <span>Locked note. Contents stay private in Apple Notes.</span>
          </div>
        ) : (
          <div className="mt-5 max-w-[68ch] text-[14.5px] leading-[1.65] [overflow-wrap:anywhere] break-words whitespace-pre-wrap text-ink-secondary">
            {body}
          </div>
        )}
      </div>
    </main>
  );
}

/** Lazily loads the complete untruncated body of an unlocked Apple Note, refreshing on live updates. */
export function useFullNoteBody(note: NoteSummaryView | undefined): string | null {
  const [loaded, setLoaded] = useState<{
    readonly id: string;
    readonly version: string;
    readonly text: string;
  } | null>(null);
  const noteId = note?.locked ? undefined : note?.id;
  const noteVersion = note !== undefined ? `${note.updatedTime}|${note.snippet}` : "";
  useEffect(() => {
    if (noteId === undefined) return;
    let active = true;
    void callDaemonRpc<{ readonly bodyText: string } | null>("notes.getBody", { id: noteId })
      .then((res) => {
        if (active && res !== null) {
          setLoaded({ id: noteId, version: noteVersion, text: res.bodyText });
        }
      })
      .catch(() => {
        void 0;
      });
    return () => {
      active = false;
    };
  }, [noteId, noteVersion]);
  return noteId !== undefined && loaded?.id === noteId && loaded.version === noteVersion
    ? loaded.text
    : null;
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
  const [folderFilter, setFolderFilter] = useState<string>("All");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const folders = ["All", ...Array.from(new Set(notes.map((n) => n.folderName))).sort()];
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
  const fullBody = useFullNoteBody(activeNote);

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
                  onClick={() => setFolderFilter(folder)}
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
                  className={`flex w-full cursor-pointer flex-col rounded-[8px] px-2.5 py-2 text-left transition-colors ${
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
      <NoteDetailReader note={activeNote} fullBody={fullBody} />
    </>
  );
}
