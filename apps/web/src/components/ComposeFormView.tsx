import { Trash2, X } from "lucide-react";
import { type KeyboardEvent, type RefObject, useState } from "react";

import type { WrittenText } from "@airdust/contracts";

import type { EmailDraft } from "../lib/composeHelpers.ts";
import { toDraftText } from "../lib/draftText.ts";
import { MAY_HAVE_BEEN_SENT } from "../lib/heldMailActions.ts";
import type { LookedUpSignature } from "../lib/mailSignature.ts";
import { fileDropHandlers, type PickedFile } from "../lib/outgoingFiles.ts";
import { findNamesakes } from "../lib/recipientInput.ts";
import { listMentionable } from "../lib/replyPeople.ts";
import { useMentions } from "../lib/useMentions.ts";
import type { AccountSummary, ContactSuggestionView } from "../lib/workspaceTypes.ts";
import { AttachedFilesRow } from "./AttachedFilesRow.tsx";
import { ComposerBar } from "./ComposerBar.tsx";
import { ComposerTextBox } from "./ComposerTextBox.tsx";
import { MailSignature } from "./MailSignature.tsx";
import { RecipientField } from "./RecipientField.tsx";
import { CustomSelect } from "./ui/custom-select.tsx";

interface ComposeFormViewProps {
  readonly draftId: string;
  readonly fromAccountId: string | undefined;
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly current: EmailDraft;
  readonly signature: LookedUpSignature;
  readonly canSend: boolean;
  readonly fromRef: RefObject<HTMLButtonElement | null>;
  readonly targetRef: RefObject<HTMLInputElement | null>;
  readonly boxRef: RefObject<HTMLDivElement | null>;
  readonly written: WrittenText;
  readonly allowSend: boolean;
  readonly isSending: boolean;
  readonly onChangeFrom: (accountId: string) => void;
  readonly onUpdateCurrent: (patch: Partial<EmailDraft>) => void;
  readonly isAttaching: boolean;
  readonly onAttachFiles: (files: ReadonlyArray<PickedFile>) => void;
  readonly onSend: () => void;
  readonly onCancel: () => void;
  readonly onDiscard: () => void;
  readonly onStartAnother?: (() => void) | undefined;
}

const RECIPIENT_LINE = "min-h-[40px] border-b border-hairline px-5 py-1";

function ComposeRecipientRows(props: {
  readonly targetRef: RefObject<HTMLInputElement | null>;
  readonly draft: EmailDraft;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly onUpdate: (patch: Partial<EmailDraft>) => void;
}) {
  const { draft, contacts, onUpdate } = props;
  const namesakes = findNamesakes([draft.target, draft.cc, draft.bcc], contacts);
  const [isExpanded, setIsExpanded] = useState(draft.cc !== "" || draft.bcc !== "");
  const showsCopies = isExpanded || draft.cc !== "" || draft.bcc !== "";
  return (
    <>
      <RecipientField
        label="To"
        value={draft.target}
        inputRef={props.targetRef}
        contacts={contacts}
        namesakes={namesakes}
        className={RECIPIENT_LINE}
        onChange={(target) => onUpdate({ target })}
      >
        {!showsCopies && (
          <button
            type="button"
            onClick={() => setIsExpanded(true)}
            className="h-8 shrink-0 cursor-pointer text-[12.5px] text-ink-muted hover:text-ink"
          >
            Cc, Bcc
          </button>
        )}
      </RecipientField>
      {showsCopies && (
        <>
          <RecipientField
            label="Cc"
            value={draft.cc}
            contacts={contacts}
            namesakes={namesakes}
            className={RECIPIENT_LINE}
            onChange={(cc) => onUpdate({ cc })}
          />
          <RecipientField
            label="Bcc"
            value={draft.bcc}
            contacts={contacts}
            namesakes={namesakes}
            className={RECIPIENT_LINE}
            onChange={(bcc) => onUpdate({ bcc })}
          />
        </>
      )}
    </>
  );
}

function ComposeFromRow(props: {
  readonly fromRef: RefObject<HTMLButtonElement | null>;
  readonly fromAccountId: string | undefined;
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly onChangeFrom: (accountId: string) => void;
}) {
  return (
    <div className="flex min-h-[42px] items-center gap-3 border-b border-hairline px-5 py-1 text-[13px]">
      <span className="w-12 shrink-0 text-ink-muted">From</span>
      {props.mailAccounts.length > 0 ? (
        <CustomSelect
          triggerRef={props.fromRef}
          ariaLabel="From account"
          value={props.fromAccountId ?? ""}
          onChange={props.onChangeFrom}
          placeholder="Choose an account"
          className="min-w-0 flex-1"
          options={props.mailAccounts.map((acc) => ({
            value: acc.id,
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

const HEADER_BUTTON =
  "airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] outline-none hover:bg-surface-selected hover:text-ink focus-visible:outline-none";

function ComposeHeaderBar({
  onCancel,
  onDiscard,
  onStartAnother,
}: {
  readonly onCancel: () => void;
  readonly onDiscard: () => void;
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
        aria-label="Discard draft"
        onClick={onDiscard}
        className={`${HEADER_BUTTON} ${onStartAnother === undefined ? "ml-auto" : ""}`}
      >
        <Trash2 size={14} strokeWidth={1.9} />
      </button>
      <button
        type="button"
        aria-label="Close compose"
        onClick={onCancel}
        className={`-mr-1 ${HEADER_BUTTON}`}
      >
        <X size={15} strokeWidth={2} />
      </button>
    </header>
  );
}

/** Compose form view matching Doop `12` (`44px` header, separate From/To/Subject rows, 460px shell). */
export function ComposeFormView(props: ComposeFormViewProps) {
  const { target: to, cc } = props.current;
  const ownAddress = props.mailAccounts.find(({ id }) => id === props.fromAccountId)?.address;
  const mentions = useMentions(props.boxRef, {
    people: listMentionable({ to, cc }, props.contacts, ownAddress),
  });
  const handleKeyDown = (event: KeyboardEvent) => {
    const isSendKey = (event.metaKey || event.ctrlKey) && event.key === "Enter";
    if (!isSendKey || event.defaultPrevented || event.nativeEvent.isComposing) return;
    const isInPopover = !event.currentTarget.contains(event.target as Node);
    if (isInPopover) return;
    event.preventDefault();
    if (!event.repeat) props.onSend();
  };
  return (
    <div
      className="flex min-h-0 flex-col"
      onKeyDown={handleKeyDown}
      {...fileDropHandlers(props.onAttachFiles)}
    >
      <ComposeHeaderBar
        onCancel={props.onCancel}
        onDiscard={props.onDiscard}
        onStartAnother={props.onStartAnother}
      />
      {props.current.mayHaveBeenSent === true && (
        <p className="border-b border-hairline px-5 py-2 text-[12.5px] text-danger">
          {MAY_HAVE_BEEN_SENT}
        </p>
      )}
      <ComposeFromRow
        fromRef={props.fromRef}
        fromAccountId={props.fromAccountId}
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

      <div className="@container min-h-0 overflow-y-auto pb-3" onKeyDown={mentions.takeKey}>
        <ComposerTextBox
          key={props.draftId}
          takesFiles
          boxRef={props.boxRef}
          mentions={mentions}
          label="Message body"
          placeholder="Write something"
          written={props.written}
          accountId={props.fromAccountId}
          isDisabled={props.isSending}
          onChange={(written) => {
            const { text: body, written: kept } = toDraftText(written);
            props.onUpdateCurrent({ body, written: kept });
          }}
          className="min-h-[200px] px-5 py-3"
        />
        <div className="px-5 empty:hidden">
          <MailSignature
            signature={props.signature}
            withSignature={props.current.withSignature}
            onChange={(withSignature) => props.onUpdateCurrent({ withSignature })}
          />
          {props.current.original !== undefined && (
            <blockquote className="mt-3 border-l border-hairline-strong pl-3 text-[12.5px] leading-[1.5] [overflow-wrap:anywhere] whitespace-pre-wrap text-ink-muted">
              {props.current.original.preview}
            </blockquote>
          )}
          <AttachedFilesRow
            files={props.current.attachments}
            isAttaching={props.isAttaching}
            onChange={(attachments) => props.onUpdateCurrent({ attachments })}
          />
        </div>
      </div>

      <ComposerBar
        boxRef={props.boxRef}
        mentions={mentions}
        allowSend={props.allowSend}
        canSend={props.canSend}
        accountId={props.fromAccountId}
        onAttachFiles={props.onAttachFiles}
        onSend={props.onSend}
      />
    </div>
  );
}
