import { useEffect, useRef, useState } from "react";

import type { ReminderOriginView } from "@airdust/contracts";
import { readPlainText } from "@airdust/shared/writtenText";

import { isAttaching, useIsSending } from "./draftActivity.ts";
import { type DraftText, isSameDraftText, toDraftText } from "./draftText.ts";
import { buildReminderDraftKey, hasSomeoneToTell } from "./reminderDraftKey.ts";
import {
  EMPTY_REPLY,
  hasSavedReply,
  readReply,
  type SavedReply,
  saveReply,
  useSavedReply,
} from "./savedDrafts.ts";
import { hasWaitingTexts, isChatHandingOver } from "./sendReply.ts";
import type { ReminderSummaryView } from "./workspaceTypes.ts";

function isUntouchedReadyReply(saved: SavedReply, ready: DraftText): boolean {
  return (
    isSameDraftText(saved, ready) &&
    saved.attachments.length === 0 &&
    !isAttaching(saved.id ?? "") &&
    saved.replyMode === "single" &&
    saved.withSignature !== false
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

function useSuggestedReply(options: {
  readonly isReady: boolean;
  readonly draftKey: string;
  readonly readyTextRef: { readonly current: string };
  readonly originRef: { readonly current: ReminderOriginView | undefined };
  readonly wasSentRef: { current: boolean };
}): void {
  const { isReady, draftKey, readyTextRef, originRef, wasSentRef } = options;
  useEffect(() => {
    if (!isReady) return undefined;
    const ready = toDraftText(readPlainText(readyTextRef.current));
    const currentOrigin = originRef.current;
    const current = readReply(draftKey);
    const hadDraft =
      (current.isSuggested !== true && hasSavedReply(current)) || hasWaitingTexts(draftKey);
    if (!hadDraft) {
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
      if (!hadDraft && !wasSentRef.current && isUntouchedReadyReply(readReply(draftKey), ready)) {
        saveReply(draftKey, EMPTY_REPLY);
      }
    };
    window.addEventListener("pagehide", clearIfUntouched);
    return () => {
      window.removeEventListener("pagehide", clearIfUntouched);
      clearIfUntouched();
    };
  }, [isReady, draftKey, readyTextRef, originRef, wasSentRef]);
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
  const readyTextRef = useRef(`Done: ${title}`);
  const originRef = useRef(origin);
  useEffect(() => {
    readyTextRef.current = `Done: ${title}`;
    originRef.current = origin;
  }, [title, origin]);
  if (hasDraft && !isSending && !isOpen) setOpenKey(draftKey);

  useEffect(() => {
    if (isStaleSuggestion) saveReply(draftKey, EMPTY_REPLY);
  }, [isStaleSuggestion, draftKey]);

  const isShown = canTell && isOpen;
  useSyncMailInboxId(draftKey, origin);
  useSuggestedReply({ isReady, draftKey, readyTextRef, originRef, wasSentRef });

  return {
    draftKey,
    isShown,
    onSent: () => {
      wasSentRef.current = true;
      setOpenKey(null);
    },
  };
}
