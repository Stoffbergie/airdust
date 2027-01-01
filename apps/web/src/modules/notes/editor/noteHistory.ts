import type { NoteState } from "../noteState.ts";

const TYPING_PAUSE_MS = 900;
const MAX_STEPS = 200;

/** Remembers how a note was before each change. Typing on without a pause is one change. */
export class NoteHistory {
  private past: Array<NoteState> = [];
  private future: Array<NoteState> = [];
  private lastTypedAt = 0;
  private lastTypedIn = "";

  /** Notes how it was before a change. `typedIn` names the line someone is typing in. */
  add(before: NoteState, typedIn = ""): void {
    const now = performance.now();
    const isTypingOn =
      typedIn !== "" &&
      typedIn === this.lastTypedIn &&
      now - this.lastTypedAt < TYPING_PAUSE_MS &&
      this.past.length > 0;
    this.lastTypedAt = now;
    this.lastTypedIn = typedIn;
    this.future = [];
    if (isTypingOn) return;
    this.past = [...this.past.slice(1 - MAX_STEPS), before];
  }

  /** Makes what is typed next a change of its own, as the caret went somewhere else. */
  endTyping(): void {
    this.lastTypedIn = "";
  }

  undo(current: NoteState): NoteState | undefined {
    const before = this.past.pop();
    if (before === undefined) return undefined;
    this.future.push(current);
    this.lastTypedIn = "";
    return before;
  }

  redo(current: NoteState): NoteState | undefined {
    const after = this.future.pop();
    if (after === undefined) return undefined;
    this.past.push(current);
    this.lastTypedIn = "";
    return after;
  }

  /** Forgets everything, for a note that was changed in another window. */
  clear(): void {
    this.past = [];
    this.future = [];
    this.lastTypedIn = "";
  }
}
