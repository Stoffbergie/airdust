import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NoteDocument, NoteFile } from "@airdust/contracts";
import type { ItemPlace } from "@airdust/shared/links/itemLink";

import { showFailure, showFailureNotice } from "../../../window/notices.ts";
import { addPicturesAt, capturePictureTarget, type PictureTarget } from "../insert/noteAdding.ts";
import { NoteSaver, type SaveProblem } from "../noteSaver.ts";
import { createNoteId, type NoteState, openState, withoutLastLines } from "../noteState.ts";
import { type LineTick, listChangedTicks } from "./lineTicks.ts";
import { NoteEditor } from "./noteEditor.ts";
import type { MergedText, NoteText } from "./noteMerge.ts";
import { uploadPicture } from "./notePictures.ts";

/** Notes that are open in this window. */
const openWritings = new Map<string, NoteWriting>();

interface NoteWritingListeners {
  readonly onTitleChange: (title: string) => void;
  readonly onProblem: (problem: SaveProblem | undefined) => void;
  readonly onSelect: (state: NoteState | undefined) => void;
  readonly onOpenItem: (place: ItemPlace) => void;
  readonly onFilesChange?: () => void;
  /** Tells that the person ticked a line with a reminder, or took the tick away. */
  readonly onTick: (tick: LineTick) => void;
}

/** One note made in Airdust while it is open: its title, its text, and saving both. */
export class NoteWriting {
  readonly id: string;
  private readonly saver: NoteSaver;
  readonly editor: NoteEditor;
  private readonly stopListening: () => void;
  private readonly uploads = new Set<Promise<void>>();
  private closing: Promise<void> | undefined;
  private hasSavedUploads = false;
  private title: string;
  private hasFiles: boolean;
  isClosed = false;
  isComposing = false;

  constructor(root: HTMLElement, document: NoteDocument, listeners: NoteWritingListeners) {
    this.id = document.id;
    openWritings.set(this.id, this);
    this.saver = NoteSaver.open(document);
    const { title, blocks } = this.saver.text;
    this.title = title;
    this.hasFiles = blocks.some((block) => block.file !== undefined);
    if (title !== document.title) listeners.onTitleChange(title);
    const notifyFiles = (next: ReadonlyArray<NoteDocument["blocks"][number]>) => {
      const nextHasFiles = next.some((block) => block.file !== undefined);
      if (nextHasFiles === this.hasFiles) return;
      this.hasFiles = nextHasFiles;
      listeners.onFilesChange?.();
    };
    this.editor = new NoteEditor(
      root,
      { id: this.id, blocks },
      {
        onChange: (next) => {
          const ticks = listChangedTicks(this.saver.text.blocks, next);
          this.saver.change({ blocks: next });
          notifyFiles(next);
          for (const tick of ticks) listeners.onTick(tick);
        },
        onComposing: (isComposing) => {
          this.isComposing = isComposing;
          if (isComposing) this.saver.hold();
          else this.saver.release();
        },
        onSelect: listeners.onSelect,
        onFiles: (files) => void this.addPictures(files),
        onOpenItem: listeners.onOpenItem,
      },
    );
    this.saver.attach({
      onMerged: (text) => this.showMerged(text, listeners),
      onProblem: listeners.onProblem,
    });
    const stopEditor = this.editor.listen();
    const keep = () => this.saver.keep();
    window.addEventListener("pagehide", keep);
    this.stopListening = () => {
      stopEditor();
      window.removeEventListener("pagehide", keep);
    };
  }

  /** Finds the currently open editor for a note in this window, if any. */
  static findOpen(noteId: string): NoteWriting | undefined {
    return openWritings.get(noteId);
  }

  /** The note as it is on the page now, also when that is not saved yet. */
  get text(): NoteText {
    return this.saver.text;
  }

  changeTitle(title: string): void {
    this.title = title;
    this.saver.change({ title });
  }

  /** Puts pictures where the caret was when they were added, one below the other. */
  async addPictures(
    files: ReadonlyArray<File>,
    options?: { readonly removeSlash?: boolean; readonly target?: PictureTarget | undefined },
  ): Promise<void> {
    const target =
      options?.target ??
      capturePictureTarget(this.editor.readState(), options?.removeSlash === true);
    const job = this.uploadAndInsert(files, target);
    this.uploads.add(job);
    try {
      await job;
    } finally {
      this.uploads.delete(job);
    }
  }

  private async uploadAndInsert(files: ReadonlyArray<File>, target: PictureTarget): Promise<void> {
    const pictures = await Promise.all(
      files.map((file) =>
        uploadPicture(file).catch((error: unknown) => {
          showFailure(error, "The picture could not be added.");
        }),
      ),
    );
    const uploaded = pictures.filter((picture): picture is NoteFile => picture !== undefined);
    if (uploaded.length === 0) return;
    if (!this.isClosed) {
      this.editor.afterComposing(() =>
        this.editor.edit((state) => addPicturesAt(state, uploaded, target)),
      );
      return;
    }
    await this.closing;
    const reopened = openWritings.get(this.id);
    if (reopened !== undefined) {
      reopened.editor.afterComposing(() =>
        reopened.editor.edit((state) => addPicturesAt(state, uploaded, target)),
      );
      return;
    }
    if (this.saver.isUnfinished) {
      try {
        const existing = await callDaemonRpc<NoteDocument | null>("notes.get", { id: this.id });
        if (existing === null) {
          this.saver.abandon();
          return;
        }
      } catch (error) {
        showFailure(error, "The picture could not be saved to the note.");
        return;
      }
      const reopenedNow = openWritings.get(this.id);
      if (reopenedNow !== undefined) {
        reopenedNow.editor.afterComposing(() =>
          reopenedNow.editor.edit((state) => addPicturesAt(state, uploaded, target)),
        );
        return;
      }
      if (this.saver.isUnfinished) {
        const next = addPicturesAt(openState(this.saver.text.blocks), uploaded, target);
        this.saver.change({ blocks: withoutLastLines(next.blocks) });
        this.saver.keep();
        this.hasSavedUploads = true;
        return;
      }
    }
    await this.savePicturesToClosedNote(uploaded, target);
  }

  private async savePicturesToClosedNote(
    uploaded: ReadonlyArray<NoteFile>,
    target: PictureTarget,
  ): Promise<void> {
    let initial: NoteDocument | null;
    try {
      initial = await callDaemonRpc<NoteDocument | null>("notes.get", { id: this.id });
    } catch (error) {
      showFailure(error, "The picture could not be saved to the note.");
      return;
    }
    if (initial === null) return;
    let current: NoteDocument = initial;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const next = addPicturesAt(openState(current.blocks), uploaded, target);
      try {
        const outcome: { readonly conflict?: NoteDocument } = await callDaemonRpc<{
          readonly conflict?: NoteDocument;
        }>("notes.save", {
          id: this.id,
          baseRevision: current.revision ?? 0,
          saveId: createNoteId(),
          title: current.title,
          blocks: withoutLastLines(next.blocks),
        });
        if (outcome.conflict === undefined) {
          this.hasSavedUploads = true;
          return;
        }
        current = outcome.conflict;
      } catch (error) {
        showFailure(error, "The picture could not be saved to the note.");
        return;
      }
    }
    showFailureNotice({
      text: "This note keeps changing in another window. Add the picture again",
    });
  }

  /** Takes in the note as it is saved now, which another window may have changed. */
  receive(document: NoteDocument): void {
    this.saver.receive(document);
  }

  /** Saves what is not saved yet, before something is done with the whole note. Tells if it is. */
  save(): Promise<boolean> {
    return this.saver.flush();
  }

  /** Saves what is left. A new note that nothing was written in is not kept. */
  async close(): Promise<void> {
    this.isClosed = true;
    this.stopListening();
    if (openWritings.get(this.id) === this) openWritings.delete(this.id);
    this.closing = this.saver.close();
    await this.closing;
    if (this.uploads.size > 0) await Promise.allSettled(this.uploads);
    if (!this.saver.isUntouched || this.hasSavedUploads || openWritings.has(this.id)) return;
    await callDaemonRpc("notes.delete", { id: this.id, onlyIfEmpty: true }).catch(() => undefined);
  }

  private showMerged(text: MergedText, listeners: NoteWritingListeners): void {
    if (text.title !== this.title.trim()) {
      this.title = text.title;
      listeners.onTitleChange(text.title);
    }
    const nextHasFiles = text.blocks.some((block) => block.file !== undefined);
    if (nextHasFiles !== this.hasFiles) {
      this.hasFiles = nextHasFiles;
      listeners.onFilesChange?.();
    }
    this.editor.replaceText(text);
  }
}
