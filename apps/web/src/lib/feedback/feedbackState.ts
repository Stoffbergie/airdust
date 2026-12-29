import { useSyncExternalStore } from "react";

import type {
  FeedbackKind,
  FeedbackPicture,
  FeedbackReportView,
  FeedbackTrace,
} from "@airdust/contracts";

/** A picture in a report that is being written. */
export interface DraftPicture extends FeedbackPicture {
  readonly id: string;
}

type FeedbackPage = "write" | "trace" | "sending" | "sent" | "waiting" | "news";

export interface FeedbackDraft {
  readonly kind: FeedbackKind;
  readonly text: string;
  readonly pictures: ReadonlyArray<DraftPicture>;
}

interface FeedbackState {
  /** Null while the panel is closed. What was written stays. */
  readonly page: FeedbackPage | null;
  readonly isOpening: boolean;
  readonly isBusy: boolean;
  readonly draft: FeedbackDraft;
  /** What the page about what is sent shows, which is also what goes out from there. */
  readonly trace: FeedbackTrace | null;
  readonly reports: ReadonlyArray<FeedbackReportView>;
  readonly problem: string | null;
}

export const EMPTY_DRAFT: FeedbackDraft = { kind: "problem", text: "", pictures: [] };

let state: FeedbackState = {
  page: null,
  isOpening: false,
  isBusy: false,
  draft: EMPTY_DRAFT,
  trace: null,
  reports: [],
  problem: null,
};
const listeners = new Set<() => void>();

export function readFeedback(): FeedbackState {
  return state;
}

export function changeFeedback(change: Partial<FeedbackState>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

export function changeDraft(change: Partial<FeedbackDraft>): void {
  changeFeedback({ draft: { ...state.draft, ...change } });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The report being written and the ones sent before. */
export function useFeedback(): FeedbackState {
  return useSyncExternalStore(subscribe, readFeedback);
}
