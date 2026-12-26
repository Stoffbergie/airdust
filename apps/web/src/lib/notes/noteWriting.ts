import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NoteDocument } from "@airdust/contracts";

import { NoteEditor } from "./noteEditor.ts";
import type { MergedText } from "./noteMerge.ts";
import { NoteSaver, type SaveProblem } from "./noteSaver.ts";

/** Notes that are open in this window. */
const openIds = new Set<string>();

interface NoteWritingListeners {
  readonly onTitleChange: (title: string) => void;
  readonly onProblem: (problem: SaveProblem | undefined) => void;
}

/** One note made in Airdust while it is open: its title, its text, and saving both. */
export class NoteWriting {
  private readonly id: string;
  private readonly saver: NoteSaver;
  private readonly editor: NoteEditor;
  private readonly stopListening: () => void;
  private title: string;

  constructor(root: HTMLElement, document: NoteDocument, listeners: NoteWritingListeners) {
    this.id = document.id;
    openIds.add(this.id);
    this.saver = NoteSaver.open(document);
    const { title, blocks } = this.saver.text;
    this.title = title;
    if (title !== document.title) listeners.onTitleChange(title);
    this.editor = new NoteEditor(
      root,
      { id: this.id, blocks },
      {
        onChange: (next) => this.saver.change({ blocks: next }),
        onComposing: (isComposing) => (isComposing ? this.saver.hold() : this.saver.release()),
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

  changeTitle(title: string): void {
    this.title = title;
    this.saver.change({ title });
  }

  focusText(): void {
    this.editor.focusStart();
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
    this.stopListening();
    openIds.delete(this.id);
    await this.saver.close();
    if (!this.saver.isUntouched || openIds.has(this.id)) return;
    await callDaemonRpc("notes.delete", { id: this.id, onlyIfEmpty: true }).catch(() => undefined);
  }

  private showMerged(text: MergedText, listeners: NoteWritingListeners): void {
    if (text.title !== this.title.trim()) {
      this.title = text.title;
      listeners.onTitleChange(text.title);
    }
    this.editor.replaceText(text);
  }
}
