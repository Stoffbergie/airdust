import { X } from "lucide-react";
import { useState, type RefObject } from "react";

import type { EmailDraft, FormatKind } from "../lib/composeHelpers.ts";
import { MAY_HAVE_BEEN_SENT } from "../lib/heldMailActions.ts";
import { formatFileSize } from "../lib/outgoingFiles.ts";
import type { AccountSummary, ContactSuggestionView } from "../lib/workspaceTypes.ts";
import { ComposeFooterBar } from "./ComposeFooterBar.tsx";
import { ComposeRecipientRow } from "./ComposeRecipientRow.tsx";
import { AttachmentChip } from "./ui/attachment-chip.tsx";
import { CustomSelect } from "./ui/custom-select.tsx";

interface ComposeFormViewProps {
  readonly draftId: string;
  readonly fromAddress: string;
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly current: EmailDraft;
  readonly canSend: boolean;
  readonly targetRef: RefObject<HTMLInputElement | null>;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly fileInputRef: RefObject<HTMLInputElement | null>;
  readonly onChangeFrom: (address: string) => void;
  readonly onUpdateCurrent: (patch: Partial<EmailDraft>) => void;
  readonly onFormat: (kind: FormatKind) => void;
  readonly isAttaching: boolean;
  readonly onAttachFiles: (files: ReadonlyArray<File>) => void;
  readonly onSend: () => void;
  readonly onCancel: () => void;
  readonly onDiscard: () => void;
  readonly onStartAnother?: (() => void) | undefined;
}

function ComposeRecipientRows(props: {
  readonly targetRef: RefObject<HTMLInputElement | null>;
  readonly draft: EmailDraft;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly onUpdate: (patch: Partial<EmailDraft>) => void;
}) {
  const { draft, contacts, onUpdate } = props;
  const [isExpanded, setIsExpanded] = useState(false);
  const showsCopies = isExpanded || draft.cc !== "" || draft.bcc !== "";
  return (
    <>
      <ComposeRecipientRow
        label="To"
        value={draft.target}
        inputRef={props.targetRef}
        contacts={contacts}
        onChange={(target) => onUpdate({ target })}
      >
        {!showsCopies && (
          <button
            type="button"
            onClick={() => setIsExpanded(true)}
            className="shrink-0 cursor-pointer text-[12.5px] text-ink-muted hover:text-ink"
          >
            Cc, Bcc
          </button>
        )}
      </ComposeRecipientRow>
      {showsCopies && (
        <>
          <ComposeRecipientRow
            label="Cc"
            value={draft.cc}
            contacts={contacts}
            onChange={(cc) => onUpdate({ cc })}
          />
          <ComposeRecipientRow
            label="Bcc"
            value={draft.bcc}
            contacts={contacts}
            onChange={(bcc) => onUpdate({ bcc })}
          />
        </>
      )}
    </>
  );
}

function ComposeFromRow(props: {
  readonly fromAddress: string;
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly onChangeFrom: (address: string) => void;
}) {
  return (
    <div className="flex min-h-[42px] items-center gap-3 border-b border-hairline px-5 py-1 text-[13px]">
      <span className="w-12 shrink-0 text-ink-muted">From</span>
      {props.mailAccounts.length > 0 ? (
        <CustomSelect
          ariaLabel="From account"
          value={props.fromAddress}
          onChange={props.onChangeFrom}
          placeholder="Choose an account"
          className="min-w-0 flex-1"
          options={props.mailAccounts.map((acc) => ({
            value: acc.address,
            label: acc.address,
            sublabel: acc.label !== acc.address ? acc.label : undefined,
          }))}
        />
      ) : (
        <span className="text-ink-muted">No mail account configured</span>
      )}
    </div>
  );
}

function ComposeAttachments(props: {
  readonly files: EmailDraft["attachments"];
  readonly isAttaching: boolean;
  readonly onChange: (files: EmailDraft["attachments"]) => void;
}) {
  if (props.files.length === 0 && !props.isAttaching) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {props.files.map((file) => (
        <AttachmentChip
          key={file.id}
          name={file.name}
          size={formatFileSize(file.sizeBytes)}
          onRemove={() => props.onChange(props.files.filter(({ id }) => id !== file.id))}
        />
      ))}
      {props.isAttaching && <span className="text-[12.5px] text-ink-muted">Attaching…</span>}
    </div>
  );
}

function ComposeHeaderBar({
  onCancel,
  onStartAnother,
}: {
  readonly onCancel: () => void;
  readonly onStartAnother?: (() => void) | undefined;
}) {
  return (
    <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-hairline px-5">
      <span className="text-[13.5px] font-semibold text-ink">New email</span>
      {onStartAnother !== undefined && (
        <button
          type="button"
          onClick={onStartAnother}
          className="mr-2 ml-auto cursor-pointer text-[12.5px] text-ink-muted hover:text-ink"
        >
          Start another
        </button>
      )}
      <button
        type="button"
        aria-label="Close compose"
        onClick={onCancel}
        className="airdust-press -mr-1 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] outline-none hover:bg-surface-selected hover:text-ink focus-visible:outline-none"
      >
        <X size={15} strokeWidth={2} />
      </button>
    </header>
  );
}

/** Compose form view matching Doop `12` (`44px` header, separate From/To/Subject rows, 460px shell). */
export function ComposeFormView(props: ComposeFormViewProps) {
  const activeAccount = props.mailAccounts.find((a) => a.address === props.fromAddress);

  const takeFiles = (event: React.SyntheticEvent, files: FileList): void => {
    if (files.length === 0) return;
    event.preventDefault();
    props.onAttachFiles([...files]);
  };

  return (
    <div
      className="flex min-h-0 flex-col"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => takeFiles(e, e.dataTransfer.files)}
      onPaste={(e) => takeFiles(e, e.clipboardData.files)}
    >
      <ComposeHeaderBar onCancel={props.onCancel} onStartAnother={props.onStartAnother} />
      {props.current.mayHaveBeenSent === true && (
        <p className="border-b border-hairline px-5 py-2 text-[12.5px] text-danger">
          {MAY_HAVE_BEEN_SENT}
        </p>
      )}
      <ComposeFromRow
        fromAddress={props.fromAddress}
        mailAccounts={props.mailAccounts}
        onChangeFrom={props.onChangeFrom}
      />

      <ComposeRecipientRows
        key={props.draftId}
        targetRef={props.targetRef}
        draft={props.current}
        contacts={props.contacts}
        onUpdate={props.onUpdateCurrent}
      />

      <label className="flex h-[40px] shrink-0 items-center gap-3 border-b border-hairline px-5 text-[13px]">
        <span className="w-12 shrink-0 text-ink-muted">Subject</span>
        <input
          type="text"
          value={props.current.subject}
          onChange={(e) => props.onUpdateCurrent({ subject: e.target.value })}
          placeholder="Subject"
          className="min-w-0 flex-1 border-0 bg-transparent font-medium text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
        />
      </label>

      <div className="min-h-0 overflow-y-auto px-5 py-3">
        <textarea
          ref={props.textareaRef}
          rows={8}
          aria-label="Message body"
          value={props.current.body}
          onChange={(e) => props.onUpdateCurrent({ body: e.target.value })}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              props.onSend();
            }
          }}
          placeholder="Write your message..."
          className="w-full resize-none border-0 bg-transparent text-[14px] leading-[1.6] text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
        />
        {activeAccount !== undefined && (
          <div className="pt-1 text-[12px] text-ink-muted">{activeAccount.displayName}</div>
        )}
        {props.current.original !== undefined && (
          <blockquote className="mt-3 border-l border-hairline-strong pl-3 text-[12.5px] leading-[1.5] [overflow-wrap:anywhere] whitespace-pre-wrap text-ink-muted">
            {props.current.original.preview}
          </blockquote>
        )}
        <input
          ref={props.fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            props.onAttachFiles([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <ComposeAttachments
          files={props.current.attachments}
          isAttaching={props.isAttaching}
          onChange={(attachments) => props.onUpdateCurrent({ attachments })}
        />
      </div>

      <ComposeFooterBar
        canSend={props.canSend}
        onFormat={props.onFormat}
        onAttachClick={() => props.fileInputRef.current?.click()}
        onDiscard={props.onDiscard}
        onSend={props.onSend}
      />
    </div>
  );
}
