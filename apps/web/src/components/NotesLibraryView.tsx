import { Lock, Search } from "lucide-react";
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { showPicked, useKeptScroll } from "../lib/useKeptScroll.ts";
import { SHOW_ALL, type NotesPlace } from "../lib/useLibraryPlaces.ts";
import type { NoteSummaryView } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { NoteDetailPane } from "./NoteDetailPane.tsx";

interface NotesLibraryViewProps {
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly place: NotesPlace;
  readonly onChangePlace: (patch: Partial<NotesPlace>) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

function fitsTitle({ title, snippet, folderName }: NoteSummaryView, query: string): boolean {
  const q = query.toLowerCase();
  return [title, snippet, folderName].some((text) => text.toLowerCase().includes(q));
}

/**
 * Finds the notes for what is typed. Notes with a fitting title show at once. When there are none,
 * the notes listed before stay until the search has answered.
 */
function useFoundNotes(
  { notes, place, onChangePlace }: NotesLibraryViewProps,
  inFolder: ReadonlyArray<NoteSummaryView>,
): ReadonlyArray<NoteSummaryView> {
  const { matches } = place;
  const query = place.query.trim();
  const [listedQuery, setListedQuery] = useState(query);
  const [failedQuery, setFailedQuery] = useState<string | null>(null);
  useEffect(() => {
    if (query.length === 0) return;
    let active = true;
    void callDaemonRpc<ReadonlyArray<string>>("notes.search", { query })
      .then((ids) => {
        if (active) onChangePlace({ matches: { query, notes, ids: new Set(ids) } });
      })
      .catch(() => {
        if (active) setFailedQuery(query);
      });
    return () => {
      active = false;
    };
  }, [query, notes, onChangePlace]);

  const findNotes = (wanted: string) =>
    inFolder.filter((note) =>
      matches?.query === wanted ? matches.ids.has(note.id) : fitsTitle(note, wanted),
    );
  const found = findNotes(query);
  const isSettled = matches?.query === query || failedQuery === query;
  if (found.length === 0 && !isSettled) return findNotes(listedQuery);
  if (listedQuery !== query) setListedQuery(query);
  return found;
}

/** Two-pane read-only Apple Notes browser shown when Notes placement is set to sidebar. */
export function NotesLibraryView(props: NotesLibraryViewProps) {
  const { notes, place, onChangePlace } = props;
  const { query } = place;
  const listRef = useKeptScroll("notes");

  const folders = [SHOW_ALL, ...Array.from(new Set(notes.map((n) => n.folderName))).sort()];
  const folderFilter = folders.includes(place.folder) ? place.folder : SHOW_ALL;
  const inFolder = notes.filter(
    (note) => folderFilter === SHOW_ALL || note.folderName === folderFilter,
  );
  const visible = useFoundNotes(props, inFolder);
  const activeNote = visible.find((n) => n.id === place.openId) ?? visible[0];

  return (
    <>
      <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
        <ListHeaderBar
          title="Notes"
          onOpenSearch={props.onOpenSearch}
          onOpenCompose={props.onOpenCompose}
        />
        <div className="border-b border-hairline px-3 py-2">
          <label className="flex items-center gap-2 rounded-[7px] border border-hairline bg-[var(--sheet-canvas)] px-2.5 py-1.5 text-[12.5px] text-ink-muted focus-within:border-accent">
            <Search size={13} className="shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => onChangePlace({ query: e.target.value })}
              placeholder="Filter notes…"
              className="w-full bg-transparent text-ink outline-none placeholder:text-ink-muted"
            />
          </label>
          {folders.length > 2 && (
            <div ref={showPicked} className="mt-2 flex flex-nowrap gap-1 overflow-x-auto pb-0.5">
              {folders.map((folder) => (
                <button
                  key={folder}
                  type="button"
                  aria-current={folderFilter === folder}
                  onClick={() => onChangePlace({ folder })}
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
        <div ref={listRef} className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2">
          {visible.length === 0 ? (
            <div className="px-3 py-4 text-[12.5px] text-ink-muted">No matching notes.</div>
          ) : (
            visible.map((note) => {
              const isSelected = activeNote?.id === note.id;
              return (
                <button
                  key={note.id}
                  type="button"
                  data-row-id={note.id}
                  aria-current={isSelected}
                  aria-label={note.title}
                  onClick={() => onChangePlace({ openId: note.id })}
                  className={`flex w-full shrink-0 cursor-pointer flex-col rounded-[8px] px-2.5 py-2 text-left transition-colors [contain-intrinsic-size:auto_40.25px] [content-visibility:auto] ${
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
