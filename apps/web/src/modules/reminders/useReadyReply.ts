import { useEffect, useRef, useState } from "react";

import type { ReminderOriginView } from "@airdust/contracts";
import { readPlainText } from "@airdust/shared/writing/writtenText";

import type { ReminderSummaryView } from "../../workspace/workspaceTypes.ts";
import { isAttaching, isDraftSending, useIsSending } from "../writing/drafts/draftActivity.ts";
import { type DraftText, isSameDraftText, toDraftText } from "../writing/drafts/draftText.ts";
import {
  EMPTY_REPLY,
  hasSavedReply,
  isStarted,
  readReply,
  type SavedReply,
  saveReply,
  useSavedReply,
} from "../writing/drafts/savedDrafts.ts";
import {
  hasOnlySuggestedWaiting,
  hasWaitingTexts,
  isChatHandingOver,
} from "../writing/editor/sendReply.ts";
import { buildReminderDraftKey, hasSomeoneToTell } from "./reminderDraftKey.ts";

let persistedJustDoneId: string | null = null;
let pendingJustDoneId: string | null = null;
let justDoneSeq = 0;
let pendingPagehideClear: (() => void) | null = null;
const justDoneListeners = new Set<() => void>();

function setPendingPagehideClear(clear: (() => void) | null): void {
  if (pendingPagehideClear !== null) {
    window.removeEventListener("pagehide", pendingPagehideClear);
  }
  pendingPagehideClear = clear;
  if (clear !== null) window.addEventListener("pagehide", clear);
}

/** Subscribes to which reminder was just marked done in the Reminders view. */
export function subscribeJustDoneId(listener: () => void): () => void {
  justDoneListeners.add(listener);
  return () => {
    justDoneListeners.delete(listener);
  };
}

/** Reads the reminder id that was just marked done in the Reminders view. */
export function readJustDoneId(): string | null {
  return persistedJustDoneId;
}

/** Claims a newer completion turn so an earlier confirmation cannot overwrite it. */
export function claimJustDoneToken(reminderId: string): number {
  justDoneSeq += 1;
  pendingJustDoneId = reminderId;
  return justDoneSeq;
}

/** Updates which reminder was just marked done, surviving temporary switches to New Message. */
export function writeJustDoneId(id: string | null, token?: number): void {
  if (id === null && token === undefined && persistedJustDoneId === null) return;
  if (token !== undefined && token < justDoneSeq) return;
  if (token === undefined) justDoneSeq += 1;
  pendingJustDoneId = null;
  if (persistedJustDoneId === id) return;
  const clearPrevious = pendingPagehideClear;
  setPendingPagehideClear(null);
  clearPrevious?.();
  persistedJustDoneId = id;
  for (const listener of justDoneListeners) listener();
}

/** Clears active or pending completion state only when it belongs to this reminder. */
export function clearJustDoneFor(id: string): void {
  if (persistedJustDoneId === id) {
    writeJustDoneId(null);
    return;
  }
  if (pendingJustDoneId === id) {
    justDoneSeq += 1;
    pendingJustDoneId = null;
  }
}

function isUntouchedReadyReply(saved: SavedReply, ready: DraftText, isMail: boolean): boolean {
  return (
    isSameDraftText(saved, ready) &&
    saved.attachments.length === 0 &&
    !isAttaching(saved.id ?? "") &&
    saved.setAside === undefined &&
    (!isMail || (saved.replyMode === "single" && saved.withSignature !== false))
  );
}

function useSyncMailInboxId(draftKey: string, origin: ReminderOriginView | undefined): void {
  const mailInboxId = origin?.source === "mail" ? origin.inboxId : undefined;
  useEffect(() => {
    if (mailInboxId === undefined) return;
    const saved = readReply(draftKey);
    if (hasSavedReply(saved) && saved.mailInboxId !== mailInboxId) {
      saveReply(draftKey, { ...saved, mailInboxId });
    }
  }, [draftKey, mailInboxId]);
}

function isInFlightSuggestion(
  draftKey: string,
  current: SavedReply,
  ready: DraftText,
  isMail: boolean,
): boolean {
  if (isMail) {
    return (
      isDraftSending(draftKey) &&
      !isStarted(current) &&
      current.setAside !== undefined &&
      current.setAside.isSuggested === true &&
      isUntouchedReadyReply(current.setAside, ready, true)
    );
  }
  return (
    isChatHandingOver(draftKey) && !hasSavedReply(current) && hasOnlySuggestedWaiting(draftKey)
  );
}

function useSuggestedReply(options: {
  readonly reminderId: string;
  readonly isReady: boolean;
  readonly draftKey: string;
  readonly readyTextRef: { readonly current: string };
  readonly originRef: { readonly current: ReminderOriginView | undefined };
  readonly wasSentRef: { current: boolean };
  readonly clearUntouchedRef: { current: (() => void) | null };
}): void {
  const { reminderId, isReady, draftKey, readyTextRef, originRef, wasSentRef, clearUntouchedRef } =
    options;
  useEffect(() => {
    if (!isReady) {
      clearUntouchedRef.current = null;
      return undefined;
    }
    const ready = toDraftText(readPlainText(readyTextRef.current));
    const currentOrigin = originRef.current;
    const isMail = currentOrigin?.source === "mail";
    const current = readReply(draftKey);
    const inFlight = isInFlightSuggestion(draftKey, current, ready, isMail);
    const hadDraft =
      !inFlight &&
      ((current.isSuggested !== true && hasSavedReply(current)) || hasWaitingTexts(draftKey));
    if (!hadDraft && !inFlight) {
      const mailMeta =
        currentOrigin?.source === "mail"
          ? { mailInboxId: currentOrigin.inboxId, answeredItemId: currentOrigin.targetId }
          : {};
      saveReply(draftKey, {
        ...EMPTY_REPLY,
        ...ready,
        ...mailMeta,
        replyMode: "single",
        isSuggested: true,
      });
    }
    wasSentRef.current = false;
    const clearIfUntouched = () => {
      if (
        !hadDraft &&
        !wasSentRef.current &&
        isUntouchedReadyReply(readReply(draftKey), ready, isMail)
      ) {
        saveReply(draftKey, EMPTY_REPLY);
      }
    };
    clearUntouchedRef.current = clearIfUntouched;
    const isPersisted = readJustDoneId() === reminderId;
    if (isPersisted) setPendingPagehideClear(clearIfUntouched);
    else window.addEventListener("pagehide", clearIfUntouched);
    return () => {
      if (!isPersisted) window.removeEventListener("pagehide", clearIfUntouched);
      if (readJustDoneId() !== reminderId) {
        if (pendingPagehideClear === clearIfUntouched) setPendingPagehideClear(null);
        clearIfUntouched();
      }
    };
  }, [reminderId, isReady, draftKey, readyTextRef, originRef, wasSentRef, clearUntouchedRef]);
}

function handleReadyReplySend(options: {
  readonly id: string;
  readonly draftKey: string;
  readonly sending: Promise<boolean>;
  readonly wasSentRef: { current: boolean };
  readonly isReadyRef: { readonly current: boolean };
  readonly clearUntouchedRef: { readonly current: (() => void) | null };
  readonly setOpenKey: (key: string | null) => void;
}): void {
  const { id, draftKey, sending, wasSentRef, isReadyRef, clearUntouchedRef, setOpenKey } = options;
  wasSentRef.current = true;
  setOpenKey(null);
  const wasPersisted = readJustDoneId() === id;
  const capturedSeq = justDoneSeq;
  const clearSnapshot = clearUntouchedRef.current;
  void sending.then((ok) => {
    if (ok) {
      if (readJustDoneId() === id && justDoneSeq === capturedSeq) writeJustDoneId(null);
      return;
    }
    wasSentRef.current = false;
    const isStillActive = wasPersisted ? readJustDoneId() === id : isReadyRef.current;
    if (!isStillActive) {
      clearSnapshot?.();
      return;
    }
    setOpenKey(draftKey);
  });
}

/**
 * The answer to who asked for a reminder. It is written for the person once they tick the reminder,
 * and forgotten when they leave it as it is. What they changed in it waits until they send it.
 */
export function useReadyReply(
  { id, title, completed }: ReminderSummaryView,
  origin: ReminderOriginView | undefined,
  isJustDone: boolean,
) {
  const draftKey = buildReminderDraftKey(id, origin);
  const canTell = completed && hasSomeoneToTell(origin);
  const isReady = canTell && isJustDone;
  const savedReply = useSavedReply(draftKey);
  const isStaleSuggestion = !isReady && savedReply.isSuggested === true;
  const hasDraft = !isStaleSuggestion && (hasSavedReply(savedReply) || hasWaitingTexts(draftKey));
  const isSending = useIsSending(draftKey) || isChatHandingOver(draftKey);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const isOpen = openKey === draftKey;
  const wasSentRef = useRef(false);
  const isReadyRef = useRef(isReady);
  const clearUntouchedRef = useRef<(() => void) | null>(null);
  const readyTextRef = useRef(`Done: ${title}`);
  const originRef = useRef(origin);
  useEffect(() => {
    readyTextRef.current = `Done: ${title}`;
    originRef.current = origin;
  }, [title, origin]);
  useEffect(() => {
    isReadyRef.current = isReady;
    return () => {
      isReadyRef.current = false;
    };
  }, [isReady]);
  if (hasDraft && !isSending && !isOpen) setOpenKey(draftKey);
  useEffect(() => {
    if (isStaleSuggestion) saveReply(draftKey, EMPTY_REPLY);
  }, [isStaleSuggestion, draftKey]);

  useSyncMailInboxId(draftKey, origin);
  useSuggestedReply({
    reminderId: id,
    isReady,
    draftKey,
    readyTextRef,
    originRef,
    wasSentRef,
    clearUntouchedRef,
  });

  return {
    draftKey,
    isShown: canTell && isOpen,
    onSent: (sending: Promise<boolean>) => {
      handleReadyReplySend({
        id,
        draftKey,
        sending,
        wasSentRef,
        isReadyRef,
        clearUntouchedRef,
        setOpenKey,
      });
    },
  };
}
