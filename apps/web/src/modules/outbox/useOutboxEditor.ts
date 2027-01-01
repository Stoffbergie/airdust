import { useCallback, useEffect, useRef, useState } from "react";

import type { OutboxItemView, WrittenText } from "@airdust/contracts";

import {
  type DraftText,
  isSameDraftText,
  readDraftText,
  toDraftText,
} from "../writing/drafts/draftText.ts";
import { saveOutboxEdit } from "./outboxLabels.ts";

interface InFlightSave {
  readonly promise: Promise<boolean>;
  readonly draft: DraftText;
}

const AUTOSAVE_MS = 400;
const inFlightSaves = new Map<string, InFlightSave>();

interface EditorState {
  draft: DraftText;
  saved: DraftText;
  failedDraft: DraftText | null;
  pendingSave: Promise<boolean> | null;
  timer: number | null;
  suppressed: boolean;
  canChange: boolean;
}

function toInitialWritten(item: OutboxItemView): WrittenText {
  const format = item.source === "mail" ? "markdown" : "plain";
  return readDraftText({ text: item.text, written: item.written }, format);
}

function clearTimer(state: EditorState): void {
  if (state.timer !== null) {
    window.clearTimeout(state.timer);
    state.timer = null;
  }
}

async function waitForPendingSave(
  itemId: string,
  state: EditorState,
  onClean?: () => void,
): Promise<boolean | null> {
  if (state.pendingSave !== null) {
    const ok = await state.pendingSave;
    if (!ok && isSameDraftText(state.draft, state.saved)) {
      onClean?.();
      return true;
    }
    const matchesFailed =
      state.failedDraft !== null && isSameDraftText(state.draft, state.failedDraft);
    return !ok && matchesFailed ? false : null;
  }
  const external = inFlightSaves.get(itemId);
  if (external !== undefined) {
    if (await external.promise) state.saved = external.draft;
    return null;
  }
  return null;
}

async function flushDraft(
  itemId: string,
  state: EditorState,
  onClean?: () => void,
): Promise<boolean> {
  clearTimer(state);
  for (;;) {
    if (!state.canChange || state.suppressed) return true;
    if (state.pendingSave !== null || inFlightSaves.has(itemId)) {
      const settled = await waitForPendingSave(itemId, state, onClean);
      if (settled !== null) return settled;
      continue;
    }
    const next = state.draft;
    if (isSameDraftText(next, state.saved)) {
      onClean?.();
      return true;
    }
    const pending = saveOutboxEdit(itemId, next.text, next.written)
      .then((ok) => {
        if (ok) {
          state.saved = next;
          state.failedDraft = null;
        } else {
          state.failedDraft = next;
        }
        return ok;
      })
      .finally(() => {
        if (inFlightSaves.get(itemId)?.promise === pending) inFlightSaves.delete(itemId);
        if (state.pendingSave === pending) state.pendingSave = null;
      });
    inFlightSaves.set(itemId, { promise: pending, draft: next });
    state.pendingSave = pending;
    const ok = await pending;
    if (!ok) return false;
    if (isSameDraftText(state.draft, state.saved)) {
      onClean?.();
      return true;
    }
  }
}

function useAutosaveEffects(options: {
  readonly stateRef: { readonly current: EditorState };
  readonly canChange: boolean;
  readonly editVersion: number;
  readonly commitEdit: () => Promise<boolean>;
}): void {
  const { stateRef, canChange, editVersion, commitEdit } = options;

  useEffect(() => {
    const state = stateRef.current;
    if (!canChange || editVersion === 0 || state.suppressed) return;
    state.timer = window.setTimeout(() => {
      state.timer = null;
      void commitEdit();
    }, AUTOSAVE_MS);
    return () => clearTimer(state);
  }, [canChange, commitEdit, editVersion, stateRef]);

  useEffect(
    () => () => {
      const state = stateRef.current;
      clearTimer(state);
      if (!state.suppressed && state.canChange && !isSameDraftText(state.draft, state.saved)) {
        void commitEdit();
      }
    },
    [commitEdit, stateRef],
  );
}

/** Manages in-place rich editing for an Outbox item with debounced autosave and flush-before-send. */
export function useOutboxEditor(item: OutboxItemView) {
  const serverWritten = toInitialWritten(item);
  const serverDraft = toDraftText(serverWritten);
  const [written, setWritten] = useState<WrittenText>(serverWritten);
  const [prevServerDraft, setPrevServerDraft] = useState<DraftText>(serverDraft);
  const [dirty, setDirty] = useState(false);
  const [editVersion, setEditVersion] = useState(0);
  if (!isSameDraftText(serverDraft, prevServerDraft)) {
    setPrevServerDraft(serverDraft);
    if (!dirty) setWritten(serverWritten);
  }
  const lastServerDraftRef = useRef<DraftText>(serverDraft);
  const stateRef = useRef<EditorState>({
    draft: serverDraft,
    saved: serverDraft,
    failedDraft: null,
    pendingSave: null,
    timer: null,
    suppressed: false,
    canChange: item.canChange,
  });

  useEffect(() => {
    const state = stateRef.current;
    state.canChange = item.canChange;
    if (isSameDraftText(prevServerDraft, lastServerDraftRef.current)) return;
    lastServerDraftRef.current = prevServerDraft;
    if (state.pendingSave !== null) return;
    state.saved = prevServerDraft;
    if (!dirty) state.draft = prevServerDraft;
  }, [dirty, item.canChange, prevServerDraft]);

  const suppressFlush = useCallback(() => {
    stateRef.current.suppressed = true;
    clearTimer(stateRef.current);
  }, []);
  const resumeFlush = useCallback(() => {
    stateRef.current.suppressed = false;
  }, []);
  const commitEdit = useCallback(
    () => flushDraft(item.id, stateRef.current, () => setDirty(false)),
    [item.id],
  );

  const handleChange = (nextWritten: WrittenText) => {
    setWritten(nextWritten);
    setDirty(true);
    stateRef.current.suppressed = false;
    stateRef.current.draft = toDraftText(nextWritten);
    stateRef.current.failedDraft = null;
    setEditVersion((count) => count + 1);
  };

  useAutosaveEffects({ stateRef, canChange: item.canChange, editVersion, commitEdit });

  return { written, handleChange, commitEdit, suppressFlush, resumeFlush };
}
