// @effect-diagnostics globalDate:off
import { toast } from "@ui-sdk/react/toast";
import { useEffect, useRef, useState } from "react";

import {
  createAttachmentFromFile,
  EMPTY_EMAIL_DRAFT,
  INITIAL_EMAIL_DRAFT,
  wrapSelection,
  type FormatKind,
} from "../lib/composeHelpers.ts";
import {
  isEmptyEmail,
  lastFromAddress,
  latestSavedEmail,
  rememberFromAddress,
  removeSavedEmail,
  type SavedEmail,
  saveEmail,
  sendDraft,
  useIsSending,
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
    readonly accountAddress: string;
    readonly target: string;
    readonly cc: string;
    readonly bcc: string;
    readonly subject: string;
    readonly body: string;
    readonly attachments: ReadonlyArray<AttachedFileItem>;
  }) => Promise<boolean>;
  readonly onClose: () => void;
}

function newEmailId(): string {
  return `email-${String(Date.now())}`;
}

function createEmailDraft(
  daemonMode: "live" | "local-fixtures",
  accounts: ReadonlyArray<AccountSummary>,
  accountId: string | null,
): SavedEmail {
  const fromAccount =
    accounts.find((account) => account.id === accountId) ??
    accounts.find((account) => account.address === lastFromAddress()) ??
    accounts[0];
  return {
    ...(daemonMode === "local-fixtures" ? INITIAL_EMAIL_DRAFT : EMPTY_EMAIL_DRAFT),
    id: newEmailId(),
    fromAddress: fromAccount?.address ?? "",
  };
}

function useEmailDraft(props: ComposeModalProps, mailAccounts: ReadonlyArray<AccountSummary>) {
  const createDraft = (mode: ComposeModalProps["daemonMode"]) =>
    createEmailDraft(mode, mailAccounts, props.accountId);
  const [draft, setDraft] = useState(
    () => props.openedEmail ?? latestSavedEmail() ?? createDraft(props.daemonMode),
  );
  const [isReopened, setIsReopened] = useState(
    () => props.openedEmail !== undefined || latestSavedEmail()?.id === draft.id,
  );
  const startAnother = () => {
    setDraft(createDraft("live"));
    setIsReopened(false);
  };
  return {
    draft,
    updateDraft: (patch: Partial<SavedEmail>) => {
      const next = { ...draft, ...patch };
      setDraft(next);
      saveEmail(next);
    },
    startAnother: isReopened ? startAnother : undefined,
  };
}

/** Compose New Message modal matching Doop `12` (`600px`, clean From/To/Subject/body/footer). */
export function ComposeModal(props: ComposeModalProps) {
  const mailAccounts = props.accounts.filter((a) => a.source === "mail" && a.enabled);
  const { draft, updateDraft, startAnother } = useEmailDraft(props, mailAccounts);
  const isSending = useIsSending(draft.id);
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  const { fromAddress } = draft;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const nextAttachId = useRef(0);
  const canSend =
    !isSending &&
    mailAccounts.some((account) => account.address === fromAddress) &&
    `${draft.target}${draft.cc}${draft.bcc}`.trim().length > 0 &&
    draft.body.trim().length > 0;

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
    if (!canSend) return;
    void sendDraft(draft.id, async () => {
      const ok = await props.onStageEmail({
        accountAddress: fromAddress,
        target: draft.target.trim(),
        cc: draft.cc.trim(),
        bcc: draft.bcc.trim(),
        subject: draft.subject.trim(),
        body: draft.body.trim(),
        attachments: draft.attachments,
      });
      if (!ok) return;
      rememberFromAddress(fromAddress);
      removeSavedEmail(draft.id);
      if (isShown.current) props.onClose();
    });
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    nextAttachId.current += 1;
    updateDraft({
      attachments: [...draft.attachments, createAttachmentFromFile(file, nextAttachId.current)],
    });
    event.target.value = "";
  };

  return (
    <OverlayShell onClose={props.onClose} title="New email" widthClass="w-[600px]">
      <fieldset disabled={isSending} className="contents">
        <ComposeFormView
          draftId={draft.id}
          fromAddress={fromAddress}
          mailAccounts={mailAccounts}
          contacts={props.contacts}
          current={draft}
          canSend={canSend}
          textareaRef={textareaRef}
          fileInputRef={fileInputRef}
          onChangeFrom={(address) => updateDraft({ fromAddress: address })}
          onUpdateCurrent={updateDraft}
          onFormat={handleFormat}
          onFileChange={handleFileChange}
          onSend={handleSend}
          onCancel={props.onClose}
          onDiscard={handleDiscard}
          onStartAnother={startAnother}
        />
      </fieldset>
    </OverlayShell>
  );
}
