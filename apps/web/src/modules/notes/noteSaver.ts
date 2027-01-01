// @effect-diagnostics globalTimers:off
import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NoteDocument, NoteSaveResult } from "@airdust/contracts";

import { tell } from "../../window/headerNotices.ts";
import { isSameText, type MergedText, mergeNoteTexts, type NoteText } from "./editor/noteMerge.ts";
import { forgetUnsavedNote, keepUnsavedNote, type UnsavedNote } from "./noteJournal.ts";
import { createNoteId, withoutLastLines } from "./noteState.ts";

const KEEP_AFTER_MS = 200;
const SAVE_AFTER_MS = 1000;
const RETRY_AFTER_MS = 3000;
const MOST_SENT_IDS = 1000;
/** A little less than the background service takes at once. */
const MOST_BYTES = 8_000_000;

/** Why the text is only in this window. One that is too long is not tried again until it changes. */
export type SaveProblem = "not-saved" | "too-long";

/** Savers currently open in this window. */
const active = new Map<string, NoteSaver>();
/** Savers whose note was closed before its text was saved. They go on trying. */
const unfinished = new Map<string, NoteSaver>();

/** Saves an open note before another action reads its stored files. */
export async function flushOpenNote(noteId: string): Promise<boolean> {
  return (await active.get(noteId)?.flush()) ?? true;
}

/**
 * Holds autosave while a note is deleted. If deletion succeeds, any edits made meanwhile are
 * dropped so closing the editor cannot bring the deleted note back.
 */
export async function runWhileHeld(noteId: string, work: () => Promise<boolean>): Promise<boolean> {
  const saver = active.get(noteId);
  saver?.hold();
  const isDone = await work();
  if (isDone) saver?.abandon();
  else saver?.release();
  return isDone;
}

interface NoteSaverListeners {
  /** Another window changed the note too, and this is both together. */
  readonly onMerged: (text: MergedText) => void;
  /** Tells why the text could not be saved, and tells nothing once all of it is. */
  readonly onProblem: (problem: SaveProblem | undefined) => void;
}

function tidyText({ title, blocks }: NoteText): NoteText {
  return { title: title.trim(), blocks: withoutLastLines(blocks) };
}

function isTooLong(text: NoteText): boolean {
  return new TextEncoder().encode(JSON.stringify(text)).length > MOST_BYTES;
}

function saveNote({ base, text }: UnsavedNote, saveId: string): Promise<NoteSaveResult> {
  return callDaemonRpc<NoteSaveResult>("notes.save", {
    id: base.id,
    baseRevision: base.revision ?? 0,
    saveId,
    title: text.title,
    blocks: text.blocks,
  });
}

/**
 * Joins unsaved text with what is saved. An earlier save of the same text adds nothing to it, and
 * neither does an older text, which is there when the notes on this Mac were put back.
 */
function joinWithSaved({ base, text, sentIds }: UnsavedNote, saved: NoteDocument): MergedText {
  const isOwnSave = saved.saveId !== undefined && sentIds.includes(saved.saveId);
  const isOlder = (saved.revision ?? 0) < (base.revision ?? 0);
  if (isOwnSave || isOlder) return { ...text, newIds: new Map() };
  return mergeNoteTexts({ base, mine: text, theirs: saved });
}

/** Saves text another window left behind, together with what was saved since. */
export async function saveAbandonedNote(
  note: UnsavedNote,
  remember: (next: UnsavedNote) => void,
): Promise<void> {
  if (isTooLong(note.text)) {
    NoteSaver.keepOversized(note);
    return;
  }
  const saveId = createNoteId();
  const sentIds = [...note.sentIds, saveId].slice(-MOST_SENT_IDS);
  const current = { ...note, sentIds };
  remember(current);
  const { conflict } = await saveNote(current, saveId);
  if (conflict === undefined) return;
  const text = joinWithSaved(current, conflict);
  if (isSameText(text, conflict)) return;
  const merged = { base: conflict, text, sentIds: [] };
  remember(merged);
  await saveAbandonedNote(merged, remember);
}

/**
 * Saves one note while it is edited: first in this window, then in the daemon. When another window
 * saved the note as well, both texts are joined.
 *
 * `base` is what the daemon has for sure and `latest` what the window shows. As long as they differ
 * or a save is still in flight, the note is not finished saving.
 */
export class NoteSaver {
  private listeners: NoteSaverListeners | undefined;
  private base: NoteDocument;
  private latest: NoteText;
  private sentIds: ReadonlyArray<string> = [];
  private saving: Promise<void> | undefined;
  private problem: SaveProblem | undefined;
  private isHeld = false;
  private isAbandoned = false;
  /** What another window saved while this one is held or saving. */
  private waiting: NoteDocument | undefined;
  private keepTimer = 0;
  private saveTimer = 0;

  private constructor(document: NoteDocument) {
    this.base = document;
    this.latest = tidyText(document);
  }

  /** Keeps an oversized recovered draft in this window so the user can shorten and save it. */
  static keepOversized(note: UnsavedNote): void {
    const id = note.base.id;
    if (!active.has(id) && !unfinished.has(id)) {
      const saver = new NoteSaver(note.base);
      saver.latest = note.text;
      saver.sentIds = note.sentIds;
      saver.problem = "too-long";
      unfinished.set(id, saver);
      saver.keep();
    }
    tell("A recovered note is too long to save.", {
      description: note.text.title || "New note",
    });
  }

  /** Opens a note for editing. Text that could not be saved the last time is still there. */
  static open(document: NoteDocument): NoteSaver {
    const saver = unfinished.get(document.id) ?? new NoteSaver(document);
    active.set(document.id, saver);
    saver.listeners = undefined;
    saver.receive(document);
    return saver;
  }

  /** Connects the open editor once it is ready to show merged text and save problems. */
  attach(listeners: NoteSaverListeners): void {
    this.listeners = listeners;
    if (this.problem !== undefined) listeners.onProblem(this.problem);
  }

  get text(): NoteText {
    return this.latest;
  }

  /** Whether nothing was ever saved in this note since it was made. */
  get isUntouched(): boolean {
    const { title, blocks } = this.latest;
    return (this.base.revision ?? 0) <= 1 && title === "" && blocks.length === 0;
  }

  /** Whether this closed saver is still retrying unsaved changes in the background. */
  get isUnfinished(): boolean {
    return unfinished.get(this.base.id) === this;
  }

  /** Neither saves nor joins texts until it is released, as a word is only half there. */
  hold(): void {
    this.isHeld = true;
  }

  release(): void {
    this.isHeld = false;
    if (this.isAbandoned) return;
    this.takeWaiting();
    if (this.needsSave() && this.saveTimer === 0) this.saveAfter(SAVE_AFTER_MS);
  }

  private clearTimers(): void {
    window.clearTimeout(this.keepTimer);
    window.clearTimeout(this.saveTimer);
    this.keepTimer = 0;
    this.saveTimer = 0;
  }

  /** Stops all further saving once the note has been deleted. */
  abandon(): void {
    this.isAbandoned = true;
    this.clearTimers();
    if (active.get(this.base.id) === this) active.delete(this.base.id);
    unfinished.delete(this.base.id);
    forgetUnsavedNote(this.base.id);
  }

  /** Takes in what the note says now. */
  change(changed: Partial<NoteText>): void {
    if (this.isAbandoned) return;
    this.latest = tidyText({ ...this.latest, ...changed });
    if (this.keepTimer === 0) {
      this.keepTimer = window.setTimeout(() => this.keep(), KEEP_AFTER_MS);
    }
    if (this.saveTimer === 0) this.saveAfter(SAVE_AFTER_MS);
  }

  /** Takes in the note as the daemon has it, which another window may have changed. */
  receive(document: NoteDocument): void {
    if (this.isAbandoned || (document.revision ?? 0) <= (this.base.revision ?? 0)) return;
    if (this.saving !== undefined) {
      this.waiting = document;
      return;
    }
    this.join(document);
    if (this.isUnsaved()) this.saveAfter(0);
  }

  /** Keeps unsaved text in this window's own storage, which is there again after a crash. */
  keep(): void {
    window.clearTimeout(this.keepTimer);
    this.keepTimer = 0;
    if (this.isAbandoned) return;
    if (this.isBusy()) keepUnsavedNote(this.describeUnsaved());
    else forgetUnsavedNote(this.base.id);
  }

  /** Saves what is not saved yet and stops listening. A save that fails is tried again later. */
  async close(): Promise<void> {
    this.listeners = undefined;
    if (active.get(this.base.id) === this) active.delete(this.base.id);
    if (this.isAbandoned) return;
    if (!this.isBusy()) {
      this.clearTimers();
      this.finish();
      this.isAbandoned = true;
      return;
    }
    unfinished.set(this.base.id, this);
    await this.flush();
  }

  /** Saves now what is not saved yet. Tells whether the daemon has all of it. */
  async flush(): Promise<boolean> {
    if (this.isAbandoned) return true;
    if (this.saving !== undefined) await this.saving;
    if (this.isAbandoned || !this.needsSave()) return true;
    this.keep();
    await this.save();
    return this.isAbandoned || (this.problem === undefined && !this.isHeld && this.flush());
  }

  private describeUnsaved(): UnsavedNote {
    return { base: this.base, text: this.latest, sentIds: this.sentIds };
  }

  private isUnsaved(): boolean {
    return !isSameText(this.latest, this.base);
  }

  private needsSave(): boolean {
    return this.isUnsaved() || this.sentIds.length > 0;
  }

  private isBusy(): boolean {
    return this.needsSave() || this.saving !== undefined;
  }

  private saveAfter(delayMs: number): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(), delayMs);
  }

  private join(theirs: NoteDocument): void {
    if (this.isHeld) {
      this.waiting = theirs;
      return;
    }
    const text = joinWithSaved(this.describeUnsaved(), theirs);
    const isNew = !isSameText(text, this.latest);
    this.base = theirs;
    this.sentIds = [];
    this.latest = { title: text.title, blocks: text.blocks };
    if (!this.isBusy()) this.finish();
    if (isNew) this.listeners?.onMerged(text);
  }

  private takeWaiting(): void {
    const { waiting } = this;
    if (waiting === undefined || this.isHeld) return;
    this.waiting = undefined;
    this.receive(waiting);
  }

  private setProblem(problem: SaveProblem | undefined): void {
    if (this.problem === problem) return;
    this.problem = problem;
    this.listeners?.onProblem(problem);
  }

  private save(): Promise<void> {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    if (this.isAbandoned) return Promise.resolve();
    if (this.saving !== undefined) return this.saving;
    if (this.isHeld) return Promise.resolve();
    if (!this.needsSave()) {
      this.finish();
      return Promise.resolve();
    }
    this.saving = this.sendText().finally(() => {
      this.saving = undefined;
      if (this.isAbandoned) return;
      this.takeWaiting();
      if (!this.needsSave()) this.finish();
    });
    return this.saving;
  }

  private finish(): void {
    this.setProblem(undefined);
    this.keep();
    unfinished.delete(this.base.id);
  }

  private async sendText(): Promise<void> {
    const sent = this.latest;
    if (isTooLong(sent)) {
      this.keep();
      this.setProblem("too-long");
      return;
    }
    const saveId = createNoteId();
    this.sentIds = [...this.sentIds, saveId].slice(-MOST_SENT_IDS);
    this.keep();
    try {
      const { revision, conflict } = await saveNote(this.describeUnsaved(), saveId);
      if (this.isAbandoned) return;
      if (conflict === undefined) {
        this.base = { id: this.base.id, ...sent, revision };
        this.sentIds = [];
      } else this.join(conflict);
      if (this.isUnsaved() && this.saveTimer === 0) {
        this.saveAfter(conflict === undefined ? SAVE_AFTER_MS : 0);
      }
    } catch {
      if (this.isAbandoned) return;
      this.keep();
      this.setProblem("not-saved");
      this.saveAfter(RETRY_AFTER_MS);
    }
  }
}
