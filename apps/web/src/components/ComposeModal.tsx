import { toast } from "@ui-sdk/react/toast";
import { useEffect, useRef, useState } from "react";

import {
  EMPTY_EMAIL_DRAFT,
  type ForwardedOriginal,
  INITIAL_EMAIL_DRAFT,
  wrapSelection,
  type FormatKind,
} from "../lib/composeHelpers.ts";
import { sendDraft, useIsAttaching, useIsSending } from "../lib/draftActivity.ts";
import { focusWithRing } from "../lib/focusRings.ts";
import { chooseSignature, isSignatureKnown, useMailSignature } from "../lib/mailSignature.ts";
import { attachFiles } from "../lib/outgoingFiles.ts";
import {
  addFilesToEmail,
  isEmptyEmail,
  lastSender,
  latestSavedEmail,
  newDraftId,
  rememberSender,
  removeSavedEmail,
  type SavedEmail,
  saveEmail,
  useSavedEmail,
} from "../lib/savedDrafts.ts";
import type {
  AccountSummary,
  AttachedFileItem,
  ContactSuggestionView,
} from "../lib/workspaceTypes.ts";
import { ComposeFormView } from "./ComposeFormView.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

interface ComposeModalProps {
  readonly daemonMode: "live" | "local-fixtures";
  readonly accounts: ReadonlyArray<AccountSummary>;
  /** The account whose mail is on screen, which a new email starts from. */
  readonly accountId: string | null;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly openedEmail?: SavedEmail | undefined;
  readonly onStageEmail: (input: {
    readonly sendId: string;
    readonly accountId: string;
    readonly target: string;
    readonly cc: string;
    readonly bcc: string;
    readonly subject: string;
    readonly body: string;
    readonly attachments: ReadonlyArray<AttachedFileItem>;
    readonly original?: ForwardedOriginal | undefined;
    readonly withSignature?: boolean | undefined;
  }) => Promise<boolean>;
  readonly onClose: () => void;
}

/**
 * Starts an email from the account on screen or used last. With several and neither, nobody is
 * guessed.
 */
function createEmailDraft(
  daemonMode: "live" | "local-fixtures",
  accounts: ReadonlyArray<AccountSummary>,
  accountId: string | null,
): SavedEmail {
  const last = lastSender();
  const fromAccount =
    accounts.find((account) => account.id === accountId) ??
    accounts.find((account) => account.id === last || account.address === last) ??
    (accounts.length === 1 ? accounts[0] : undefined);
  return {
    ...(daemonMode === "local-fixtures" ? INITIAL_EMAIL_DRAFT : EMPTY_EMAIL_DRAFT),
    id: newDraftId("email"),
    fromAccountId: fromAccount?.id,
  };
}

function useEmailDraft(props: ComposeModalProps, mailAccounts: ReadonlyArray<AccountSummary>) {
  const createDraft = (mode: ComposeModalProps["daemonMode"]) =>
    createEmailDraft(mode, mailAccounts, props.accountId);
  const [written, setWritten] = useState(
    () => props.openedEmail ?? latestSavedEmail() ?? createDraft(props.daemonMode),
  );
  const { id } = written;
  const saved = useSavedEmail(id);
  const [isReopened, setIsReopened] = useState(saved !== undefined);
  const attachments = saved?.attachments ?? written.attachments;
  const draft = { ...written, attachments };
  const sender = mailAccounts.find((account) =>
    draft.fromAccountId === undefined
      ? account.address === draft.fromAddress
      : account.id === draft.fromAccountId,
  );
  const signature = useMailSignature(sender?.id);
  const startAnother = () => {
    setWritten(createDraft("live"));
    setIsReopened(false);
  };
  return {
    draft,
    sender,
    signature,
    updateDraft: (patch: Partial<SavedEmail>) => {
      const next = { ...draft, ...patch };
      setWritten(next);
      saveEmail(next);
    },
    attach: (files: ReadonlyArray<File>) =>
      void attachFiles(draft, files, {
        keepDraft: () => saveEmail(draft),
        addFiles: (added) => addFilesToEmail(id, added),
      }),
    startAnother: isReopened ? startAnother : undefined,
  };
}

/** Whether the window is still open, for what ends after it may have been closed. */
function useIsShown() {
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  return isShown;
}

/** Compose New Message modal matching Doop `12` (`600px`, clean From/To/Subject/body/footer). */
export function ComposeModal(props: ComposeModalProps) {
  const mailAccounts = props.accounts.filter((a) => a.source === "mail" && a.enabled);
  const { draft, sender, signature, updateDraft, attach, startAnother } = useEmailDraft(
    props,
    mailAccounts,
  );
  const isSending = useIsSending(draft.id);
  const isShown = useIsShown();
  const isAttaching = useIsAttaching(draft.id);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fromRef = useRef<HTMLButtonElement>(null);
  const targetRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const canSend =
    !isSending &&
    !isAttaching &&
    (sender === undefined || isSignatureKnown(signature, draft.withSignature)) &&
    mailAccounts.length > 0 &&
    `${draft.target}${draft.cc}${draft.bcc}`.trim().length > 0 &&
    (draft.body.trim().length > 0 || draft.attachments.length > 0 || draft.original !== undefined);

  const handleDiscard = () => {
    removeSavedEmail(draft.id);
    props.onClose();
    if (isEmptyEmail(draft)) return;
    toast("Draft discarded", {
      action: { label: "Undo", onAction: () => saveEmail(draft) },
    });
  };

  const handleFormat = (kind: FormatKind) => {
    const el = textareaRef.current;
    const { nextBody, nextPos } = wrapSelection(
      draft.body,
      el?.selectionStart ?? draft.body.length,
      el?.selectionEnd ?? draft.body.length,
      kind,
    );
    updateDraft({ body: nextBody });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleSend = () => {
    if (canSend && sender === undefined) focusWithRing(fromRef.current);
    if (!canSend || sender === undefined) return;
    void sendDraft(draft.id, async () => {
      const ok = await props.onStageEmail({
        sendId: draft.id,
        accountId: sender.id,
        target: draft.target.trim(),
        cc: draft.cc.trim(),
        bcc: draft.bcc.trim(),
        subject: draft.subject.trim(),
        body: draft.body.trim(),
        attachments: draft.attachments,
        original: draft.original,
        withSignature: chooseSignature(signature, draft.withSignature),
      });
      if (!ok) return;
      rememberSender(sender.id);
      removeSavedEmail(draft.id);
      if (isShown.current) props.onClose();
    });
  };

  return (
    <OverlayShell
      onClose={props.onClose}
      title="New email"
      widthClass="w-[600px]"
      initialFocus={() => (draft.target === "" ? targetRef : textareaRef).current}
    >
      <fieldset disabled={isSending} className="contents">
        <ComposeFormView
          draftId={draft.id}
          fromAccountId={sender?.id}
          mailAccounts={mailAccounts}
          contacts={props.contacts}
          current={draft}
          signature={signature}
          canSend={canSend}
          fromRef={fromRef}
          targetRef={targetRef}
          textareaRef={textareaRef}
          fileInputRef={fileInputRef}
          onChangeFrom={(accountId) => updateDraft({ fromAccountId: accountId })}
          onUpdateCurrent={updateDraft}
          onFormat={handleFormat}
          isAttaching={isAttaching}
          onAttachFiles={attach}
          onSend={handleSend}
          onCancel={props.onClose}
          onDiscard={handleDiscard}
          onStartAnother={startAnother}
        />
      </fieldset>
    </OverlayShell>
  );
}
