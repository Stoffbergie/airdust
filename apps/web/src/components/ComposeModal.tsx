import { toast } from "@ui-sdk/react/toast";
import { useEffect, useMemo, useRef, useState } from "react";

import type { WrittenText } from "@airdust/contracts";

import {
  EMPTY_EMAIL_DRAFT,
  type ForwardedOriginal,
  INITIAL_EMAIL_DRAFT,
} from "../lib/composeHelpers.ts";
import {
  forgetDiscardedDraft,
  holdDiscardedDraft,
  sendDraft,
  useIsAttaching,
  useIsSending,
  withDiscardedFiles,
} from "../lib/draftActivity.ts";
import { hasWords, readDraftText, toSentText } from "../lib/draftText.ts";
import { focusWithRing } from "../lib/focusRings.ts";
import { chooseSignature, isSignatureKnown, useMailSignature } from "../lib/mailSignature.ts";
import { attachFiles, type PickedFile } from "../lib/outgoingFiles.ts";
import {
  addFilesToEmail,
  chooseFirstSender,
  isEmptyEmail,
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
  readonly allowSend: boolean;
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
    readonly written?: WrittenText | undefined;
    readonly attachments: ReadonlyArray<AttachedFileItem>;
    readonly original?: ForwardedOriginal | undefined;
    readonly withSignature?: boolean | undefined;
  }) => Promise<boolean>;
  readonly onClose: () => void;
}

function createEmailDraft(
  daemonMode: "live" | "local-fixtures",
  accounts: ReadonlyArray<AccountSummary>,
  accountId: string | null,
): SavedEmail {
  return {
    ...(daemonMode === "local-fixtures" ? INITIAL_EMAIL_DRAFT : EMPTY_EMAIL_DRAFT),
    id: newDraftId("email"),
    fromAccountId: chooseFirstSender(accounts, accountId)?.id,
  };
}

function useEmailDraft(props: ComposeModalProps, mailAccounts: ReadonlyArray<AccountSummary>) {
  const createDraft = (mode: ComposeModalProps["daemonMode"]) =>
    createEmailDraft(mode, mailAccounts, props.accountId);
  const [written, setWritten] = useState(() => {
    const { openedEmail } = props;
    if (openedEmail === undefined) return latestSavedEmail() ?? createDraft(props.daemonMode);
    if (openedEmail.fromAccountId !== undefined || openedEmail.fromAddress !== undefined) {
      return openedEmail;
    }
    return { ...openedEmail, fromAccountId: chooseFirstSender(mailAccounts, props.accountId)?.id };
  });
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
    attach: (files: ReadonlyArray<PickedFile>) =>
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
  const fromRef = useRef<HTMLButtonElement>(null);
  const targetRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const { body, written: savedText } = draft;
  const written = useMemo(
    () => readDraftText({ text: body, written: savedText }, "markdown"),
    [body, savedText],
  );
  const canSend =
    !isSending &&
    !isAttaching &&
    (sender === undefined || isSignatureKnown(signature, draft.withSignature)) &&
    mailAccounts.length > 0 &&
    `${draft.target}${draft.cc}${draft.bcc}`.trim().length > 0 &&
    (hasWords(written) || draft.attachments.length > 0 || draft.original !== undefined);

  const handleDiscard = () => {
    removeSavedEmail(draft.id);
    props.onClose();
    if (isEmptyEmail(draft)) return;
    holdDiscardedDraft(draft.id, draft.attachments);
    toast("Draft discarded", {
      action: { label: "Undo", onAction: () => saveEmail(withDiscardedFiles(draft)) },
      onDismiss: () => forgetDiscardedDraft(draft.id),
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
        ...toSentText({ text: body, written: savedText }, "markdown"),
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
      initialFocus={() => (draft.target === "" ? targetRef : boxRef).current}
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
          boxRef={boxRef}
          written={written}
          allowSend={props.allowSend}
          isSending={isSending}
          onChangeFrom={(accountId) => updateDraft({ fromAccountId: accountId })}
          onUpdateCurrent={updateDraft}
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
