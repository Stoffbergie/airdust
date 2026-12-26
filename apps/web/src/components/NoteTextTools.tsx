import { type RefObject, useEffect, useMemo } from "react";

import type { NoteBlockKind } from "@airdust/contracts";

import { addKind, addTable, capturePictureTarget } from "../lib/notes/noteAdding.ts";
import { toggleSelectedFormat } from "../lib/notes/noteFormatting.ts";
import { ADD_CHOICES, filterChoices } from "../lib/notes/noteKindChoices.ts";
import { turnInto } from "../lib/notes/noteKinds.ts";
import { linkSelected } from "../lib/notes/noteLook.ts";
import { NOTE_TOOLS_ATTRIBUTE, noticeLeavingTools } from "../lib/notes/noteMouse.ts";
import { choosePictures } from "../lib/notes/notePictures.ts";
import type { NoteState } from "../lib/notes/noteState.ts";
import type { NoteWriting } from "../lib/notes/noteWriting.ts";
import type { NoteTools } from "../lib/notes/useNoteTools.ts";
import { NoteChoiceList } from "./NoteChoiceList.tsx";
import { NoteToolbar } from "./NoteToolbar.tsx";

interface NoteTextToolsProps {
  readonly tools: NoteTools;
  readonly writingRef: RefObject<NoteWriting | null>;
  readonly onClose: () => void;
}

/** What is offered next to the text: a bar above selected words, or a list after a slash. */
export function NoteTextTools({ tools, writingRef, onClose }: NoteTextToolsProps) {
  const edit = (change: (state: NoteState) => NoteState) => {
    writingRef.current?.editor.focus();
    writingRef.current?.editor.edit(change);
  };
  const add = (kind: NoteBlockKind) => {
    if (kind === "table") return edit(addTable);
    if (kind !== "picture") return edit((state) => addKind(state, kind));
    const writing = writingRef.current;
    const target =
      writing === null ? undefined : capturePictureTarget(writing.editor.readState(), true);
    onClose();
    choosePictures((files) => {
      if (files.length > 0) void writing?.addPictures(files, { target });
    });
  };
  const words = tools.type === "add" ? tools.words : undefined;
  const choices = useMemo(() => filterChoices(ADD_CHOICES, words ?? ""), [words]);
  useSelectionMark(tools.range);
  return (
    <div
      className="contents"
      onBlur={() => noticeLeavingTools(onClose)}
      {...{ [NOTE_TOOLS_ATTRIBUTE]: "" }}
    >
      {tools.type === "look" && (
        <NoteToolbar
          look={tools.look}
          range={tools.range}
          onFormat={(format) => edit((state) => toggleSelectedFormat(state, format))}
          onTurn={(kind) => edit((state) => turnInto(state, kind))}
          onLink={(address) => edit((state) => linkSelected(state, address))}
          onLeave={() => writingRef.current?.editor.focus()}
        />
      )}
      {tools.type === "add" && choices.length > 0 && (
        <NoteChoiceList
          label="Add"
          choices={choices}
          near={tools.range}
          onPick={add}
          onClose={onClose}
        />
      )}
    </div>
  );
}

/** Keeps the selected words marked while the bar above them has the focus. */
function useSelectionMark(range: Range): void {
  useEffect(() => {
    CSS.highlights.set("note-selection", new Highlight(range));
    return () => void CSS.highlights.delete("note-selection");
  }, [range]);
}
