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
  /** What was looked at or kept before, so that exactly that goes with it. */
  readonly trace: FeedbackTrace | null;
}

interface FeedbackState {
  /** Null while the panel is closed. What was written stays. */
  readonly page: FeedbackPage | null;
  readonly isOpening: boolean;
  /** Opened from a dialog, so that it stands in front of that and not in its corner. */
  readonly isOverDialog: boolean;
  readonly isBusy: boolean;
  /** Pictures that are still being read, for which sending waits. */
  readonly picturesToCome: number;
  readonly draft: FeedbackDraft;
  /** What the page about what is sent shows, which is also what goes out from there. */
  readonly trace: FeedbackTrace | null;
  readonly reports: ReadonlyArray<FeedbackReportView>;
  /** The report the page is about, when it waits or has news. */
  readonly shownId: string | null;
  readonly problem: string | null;
}

export const EMPTY_DRAFT: FeedbackDraft = { kind: "problem", text: "", pictures: [], trace: null };

let state: FeedbackState = {
  page: null,
  isOpening: false,
  isOverDialog: false,
  isBusy: false,
  picturesToCome: 0,
  draft: EMPTY_DRAFT,
  trace: null,
  reports: [],
  shownId: null,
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
