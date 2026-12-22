import { FileText, Lock } from "lucide-react";
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { NoteSummaryView } from "../lib/workspaceTypes.ts";

/** Lazily loads the complete untruncated body of an unlocked Apple Note, refreshing on live updates. */
function useFullNoteBody(note: NoteSummaryView | undefined): string | null {
  const [loaded, setLoaded] = useState<{ readonly id: string; readonly text: string } | null>(null);
  const openNote = note?.locked ? undefined : note;
  useEffect(() => {
    if (openNote === undefined) return;
    let active = true;
    void callDaemonRpc<{ readonly bodyText: string } | null>("notes.getBody", { id: openNote.id })
      .then((res) => {
        if (active && res !== null) setLoaded({ id: openNote.id, text: res.bodyText });
      })
      .catch(() => {
        void 0;
      });
    return () => {
      active = false;
    };
  }, [openNote]);
  return openNote !== undefined && loaded?.id === openNote.id ? loaded.text : null;
}

/** Reads one note with its folder, date and full text. */
export function NoteDetailPane({ note }: { readonly note: NoteSummaryView | undefined }) {
  const fullBody = useFullNoteBody(note);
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
            <>
              <span>·</span>
              <span className="tabular-nums">
                {String(note.checklistDone)} of {String(note.checklistTotal)} done
              </span>
            </>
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
