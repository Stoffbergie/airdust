import { toast } from "@ui-sdk/react/toast";
import { useEffect, useMemo, useRef } from "react";

import type { NewMessageHints } from "@airdust/contracts";

import { isDraftSending, sendDraft, useIsAttaching, useIsSending } from "./draftActivity.ts";
import { hasWords, readDraftText, toSentText } from "./draftText.ts";
import { chooseSignature, isSignatureKnown } from "./mailSignature.ts";
import { moveToConversation } from "./newMessageHints.ts";
import {
  isEmptyEmail,
  rememberSender,
  removeSavedEmail,
  type SavedEmail,
  saveEmail,
} from "./savedDrafts.ts";
import { type EmailStart, useEmailDraft } from "./useEmailDraft.ts";
import type { StageNewMailInput } from "./workspaceActions.ts";

/** Leaves the page for good when its email is still going out while something else is shown. */
function useCloseWhileSending(draftId: string, onClose: () => void): void {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(
    () => () => {
      if (isDraftSending(draftId)) closeRef.current();
    },
    [draftId],
  );
}

interface NewMessageInput {
  readonly start: EmailStart;
  readonly opened: SavedEmail | undefined;
  readonly onStageEmail: (mail: StageNewMailInput) => Promise<boolean>;
  readonly onOpenMail: (inboxId: string) => void;
  readonly onClose: () => void;
  /** Asks which account it goes out from, when nobody chose one. */
  readonly onAskAccount: () => void;
}

/** Sends the email on screen, once it has everything it needs. */
function useSendEmail(
  { draft, sender, signature }: ReturnType<typeof useEmailDraft>,
  { start, onStageEmail, onClose, onAskAccount }: NewMessageInput,
) {
  const isSending = useIsSending(draft.id);
  const isAttaching = useIsAttaching(draft.id);
  useCloseWhileSending(draft.id, onClose);
  const { body, written: savedText } = draft;
  const written = useMemo(
    () => readDraftText({ text: body, written: savedText }, "markdown"),
    [body, savedText],
  );
  const hasContent =
    hasWords(written) || draft.attachments.length > 0 || draft.original !== undefined;
  const canSend =
    !isSending &&
    !isAttaching &&
    hasContent &&
    (sender === undefined || isSignatureKnown(signature, draft.withSignature)) &&
    start.mailAccounts.length > 0 &&
    `${draft.target}${draft.cc}${draft.bcc}`.trim().length > 0;

  const send = () => {
    if (canSend && sender === undefined) onAskAccount();
    if (!canSend || sender === undefined) return;
    void sendDraft(draft.id, async () => {
      const isAccepted = await onStageEmail({
        sendId: draft.id,
        accountId: sender.id,
        to: draft.target.trim(),
        cc: draft.cc.trim(),
        bcc: draft.bcc.trim(),
        subject: draft.subject.trim(),
        ...toSentText({ text: body, written: savedText }, "markdown"),
        attachments: draft.attachments,
        original: draft.original,
        withSignature: chooseSignature(signature, draft.withSignature),
      });
      if (!isAccepted) return;
      rememberSender(sender.id);
      removeSavedEmail(draft.id);
      onClose();
    });
  };
  return { written, isSending, isAttaching, canSend, send };
}

/** Everything the page of a new message shows and does, apart from where the keyboard is. */
export function useNewMessage(input: NewMessageInput) {
  const email = useEmailDraft(input.start, input.opened);
  const { draft } = email;
  return {
    ...email,
    ...useSendEmail(email, input),
    discard: () => {
      removeSavedEmail(draft.id);
      input.onClose();
      if (isEmptyEmail(draft)) return;
      toast("Draft discarded", { action: { label: "Undo", onAction: () => saveEmail(draft) } });
    },
    openGoing: (going: NonNullable<NewMessageHints["going"]>) => {
      if (!moveToConversation(draft, going)) toast("Your new message is kept in Unsent");
      input.onOpenMail(going.inboxId);
    },
  };
}
