import { type RefObject, useEffect, useMemo, useRef } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView, NewMessageHints } from "@airdust/contracts";

import { tell } from "../../../window/headerNotices.ts";
import { showFailure } from "../../../window/notices.ts";
import { chooseSignature, isSignatureKnown } from "../../mail/reply/mailSignature.ts";
import {
  forgetDiscardedDraft,
  holdDiscardedDraft,
  isDraftSending,
  markDraftOpen,
  sendDraft,
  useIsAttaching,
  useIsSending,
  wasEmailRemoved,
  withDiscardedFiles,
} from "../drafts/draftActivity.ts";
import { hasWords, readDraftText, toSentText } from "../drafts/draftText.ts";
import {
  isEmptyEmail,
  readSavedEmail,
  removeSavedEmail,
  type SavedEmail,
  saveEmail,
} from "../drafts/savedDrafts.ts";
import { type EmailStart, useEmailDraft } from "../drafts/useEmailDraft.ts";
import { focusUnlessTyping } from "../editor/textBoxFocus.ts";
import type { StageNewMailInput } from "./newMailAction.ts";
import { listChosen, moveToConversation } from "./newMessageHints.ts";

interface NewMessageInput {
  readonly start: EmailStart;
  readonly opened: SavedEmail | undefined;
  readonly onStageEmail: (mail: StageNewMailInput) => Promise<boolean>;
  readonly onOpenMail: (inboxId: string) => void;
  readonly onBindEmail: (email: SavedEmail) => void;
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
      removeSavedEmail(draft.id);
      onClose();
    });
  };
  return { written, hasContent, isSending, isAttaching, canSend, send };
}

function isGoingMatchUnchanged(
  latest: SavedEmail,
  started: {
    readonly id: string;
    readonly accountId: string | undefined;
    readonly subject: string;
    readonly recipients: string;
  },
  currentAccountId: string | undefined,
): boolean {
  return (
    latest.id === started.id &&
    currentAccountId === started.accountId &&
    latest.subject.trim() === started.subject &&
    listChosen(latest).join(",") === started.recipients
  );
}

async function resolveLiveGoing(
  going: NonNullable<NewMessageHints["going"]>,
  item: InboxItemView,
  latest: SavedEmail,
  accountId: string | undefined,
): Promise<NonNullable<NewMessageHints["going"]> | undefined> {
  if (item.title === going.title) return going;
  if (accountId === undefined) return undefined;
  const fresh = await callDaemonRpc<NewMessageHints>("mail.getNewMessageHints", {
    accountId,
    subject: latest.subject,
    chosen: listChosen(latest),
  });
  return fresh.going?.inboxId === going.inboxId ? fresh.going : undefined;
}

function isComposeStillOnStarted(state: {
  readonly started: {
    readonly id: string;
    readonly accountId: string | undefined;
    readonly subject: string;
    readonly recipients: string;
  };
  readonly draftRef: { readonly current: SavedEmail };
  readonly senderIdRef: { readonly current: string | undefined };
  readonly isMountedRef: { readonly current: boolean };
}): boolean {
  const { started, draftRef, senderIdRef, isMountedRef } = state;
  return (
    isMountedRef.current &&
    isGoingMatchUnchanged(draftRef.current, started, senderIdRef.current) &&
    !isDraftSending(started.id) &&
    !wasEmailRemoved(started.id)
  );
}

async function openGoingConversation(
  going: NonNullable<NewMessageHints["going"]>,
  state: {
    readonly started: {
      readonly id: string;
      readonly accountId: string | undefined;
      readonly subject: string;
      readonly recipients: string;
    };
    readonly draftRef: { readonly current: SavedEmail };
    readonly senderIdRef: { readonly current: string | undefined };
    readonly isMountedRef: { readonly current: boolean };
    readonly isMovingRef: { current: boolean };
    readonly onOpenMailRef: { readonly current: (inboxId: string) => void };
  },
): Promise<void> {
  const { started, draftRef, isMountedRef, isMovingRef } = state;
  if (isMovingRef.current) return;
  isMovingRef.current = true;
  try {
    const item = await callDaemonRpc<InboxItemView | null>("inbox.getItem", { id: going.inboxId });
    if (!isComposeStillOnStarted(state)) return;
    if (item === null) {
      tell("That conversation is no longer in Chats");
      return;
    }
    const liveGoing = await resolveLiveGoing(going, item, draftRef.current, started.accountId);
    if (!isComposeStillOnStarted(state)) return;
    if (liveGoing === undefined) {
      tell("That conversation changed");
      return;
    }
    if (!moveToConversation(draftRef.current, liveGoing)) {
      tell("Your new message is kept in Unsent");
    }
    state.onOpenMailRef.current(liveGoing.inboxId);
  } catch (error) {
    if (isMountedRef.current && !wasEmailRemoved(started.id)) {
      showFailure(error, "Could not check that conversation");
    }
  } finally {
    isMovingRef.current = false;
  }
}

function savePrefilledEmail(email: SavedEmail): void {
  if (
    !isEmptyEmail(email) &&
    readSavedEmail(email.id) === undefined &&
    !wasEmailRemoved(email.id)
  ) {
    saveEmail(email);
  }
}

function discardEmailDraft(draft: SavedEmail, onClose: () => void): void {
  removeSavedEmail(draft.id);
  onClose();
  if (isEmptyEmail(draft)) return;
  holdDiscardedDraft(draft.id, draft.attachments);
  tell("Draft discarded", {
    action: { label: "Undo", onAction: () => saveEmail(withDiscardedFiles(draft)) },
    onDismiss: () => forgetDiscardedDraft(draft.id),
  });
}

/** Gives the keyboard to a line when a send that did not work left it nowhere. */
export function useFocusAfterSending(
  isSending: boolean,
  lineRef: RefObject<HTMLElement | null>,
): void {
  const wasSendingRef = useRef(isSending);
  useEffect(() => {
    const isOver = wasSendingRef.current && !isSending;
    wasSendingRef.current = isSending;
    if (isOver) focusUnlessTyping(lineRef.current);
  }, [isSending, lineRef]);
}

/** Everything the window of a new message shows and does, apart from where the keyboard is. */
export function useNewMessage(input: NewMessageInput) {
  const email = useEmailDraft(input.start, input.opened);
  const { draft, sender } = email;
  const draftRef = useRef(draft);
  const senderIdRef = useRef(sender?.id);
  const onOpenMailRef = useRef(input.onOpenMail);
  const onBindEmailRef = useRef(input.onBindEmail);
  const isMountedRef = useRef(true);
  const isMovingRef = useRef(false);
  const isPrefilledRef = useRef(input.opened !== undefined);
  useEffect(() => {
    draftRef.current = draft;
    senderIdRef.current = sender?.id;
    onOpenMailRef.current = input.onOpenMail;
    onBindEmailRef.current = input.onBindEmail;
  }, [draft, sender?.id, input.onOpenMail, input.onBindEmail]);
  useEffect(() => {
    isMountedRef.current = true;
    const current = draftRef.current;
    onBindEmailRef.current(current);
    if (isPrefilledRef.current) savePrefilledEmail(current);
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  useEffect(() => markDraftOpen(`email:${draft.id}`), [draft.id]);
  return {
    ...email,
    update: (patch: Partial<SavedEmail>) => {
      email.update(patch);
      if ("fromAccountId" in patch || "withSignature" in patch) {
        onBindEmailRef.current({ ...draft, ...patch });
      }
    },
    ...useSendEmail(email, input),
    discard: () => discardEmailDraft(draft, input.onClose),
    openGoing: (going: NonNullable<NewMessageHints["going"]>) => {
      void openGoingConversation(going, {
        started: {
          id: draft.id,
          accountId: sender?.id,
          subject: draft.subject.trim(),
          recipients: listChosen(draft).join(","),
        },
        draftRef,
        senderIdRef,
        isMountedRef,
        isMovingRef,
        onOpenMailRef,
      });
    },
  };
}
