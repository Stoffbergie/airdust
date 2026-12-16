import { useRef, useState } from "react";

import {
  createAttachmentFromFile,
  EMPTY_EMAIL_DRAFT,
  INITIAL_EMAIL_DRAFT,
  wrapSelection,
  type EmailDraft,
  type FormatKind,
} from "../lib/composeHelpers.ts";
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
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly onStageEmail: (input: {
    readonly accountAddress: string;
    readonly target: string;
    readonly subject: string;
    readonly body: string;
    readonly attachments: ReadonlyArray<AttachedFileItem>;
  }) => Promise<boolean>;
  readonly onClose: () => void;
}

/** Compose New Message modal matching Doop `12` (`600px`, clean From/To/Subject/body/footer). */
export function ComposeModal(props: ComposeModalProps) {
  const mailAccounts = props.accounts.filter((a) => a.source === "mail" && a.enabled);
  const [fromAddress, setFromAddress] = useState(mailAccounts[0]?.address ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [draft, setDraft] = useState<EmailDraft>(() =>
    props.daemonMode === "local-fixtures" ? INITIAL_EMAIL_DRAFT : EMPTY_EMAIL_DRAFT,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const nextAttachId = useRef(0);
  const canSend =
    !submitting &&
    fromAddress.length > 0 &&
    draft.target.trim().length > 0 &&
    draft.body.trim().length > 0;

  const updateDraft = (patch: Partial<EmailDraft>) => setDraft((prev) => ({ ...prev, ...patch }));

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

  const handleSend = async () => {
    if (!canSend) return;
    setSubmitting(true);
    try {
      const ok = await props.onStageEmail({
        accountAddress: fromAddress,
        target: draft.target.trim(),
        subject: draft.subject.trim(),
        body: draft.body.trim(),
        attachments: draft.attachments,
      });
      if (ok) {
        props.onClose();
      }
    } finally {
      setSubmitting(false);
    }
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
      <ComposeFormView
        fromAddress={fromAddress}
        mailAccounts={mailAccounts}
        contacts={props.contacts}
        current={draft}
        canSend={canSend}
        textareaRef={textareaRef}
        fileInputRef={fileInputRef}
        onChangeFrom={setFromAddress}
        onUpdateCurrent={updateDraft}
        onFormat={handleFormat}
        onFileChange={handleFileChange}
        onSend={() => void handleSend()}
        onCancel={props.onClose}
      />
    </OverlayShell>
  );
}
