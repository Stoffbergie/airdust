import { X } from "lucide-react";
import { useState, type RefObject } from "react";

import type { EmailDraft, FormatKind } from "../lib/composeHelpers.ts";
import { MAY_HAVE_BEEN_SENT } from "../lib/heldMailActions.ts";
import type { AccountSummary, ContactSuggestionView } from "../lib/workspaceTypes.ts";
import { ComposeFooterBar } from "./ComposeFooterBar.tsx";
import { AttachmentChip } from "./ui/attachment-chip.tsx";
import { CustomSelect } from "./ui/custom-select.tsx";

interface ComposeFormViewProps {
  readonly fromAddress: string;
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly current: EmailDraft;
  readonly canSend: boolean;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly fileInputRef: RefObject<HTMLInputElement | null>;
  readonly onChangeFrom: (address: string) => void;
  readonly onUpdateCurrent: (patch: Partial<EmailDraft>) => void;
  readonly onFormat: (kind: FormatKind) => void;
  readonly onFileChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  readonly onSend: () => void;
  readonly onCancel: () => void;
  readonly onDiscard: () => void;
  readonly onStartAnother?: (() => void) | undefined;
}

function ComposeToRow(props: {
  readonly target: string;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly onChange: (next: string) => void;
}) {
  const [showList, setShowList] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const query = props.target.trim().toLowerCase();
  const matches =
    query.length === 0
      ? []
      : props.contacts
          .filter(
            (c) => c.name.toLowerCase().includes(query) || c.email.toLowerCase().includes(query),
          )
          .slice(0, 4);

  return (
    <div className="relative">
      <div className="flex h-[40px] items-center gap-3 border-b border-hairline px-5 text-[13px]">
        <span className="w-12 shrink-0 text-ink-muted">To</span>
        <input
          type="text"
          aria-label="To recipients"
          value={props.target}
          onFocus={() => setShowList(true)}
          onBlur={() => setShowList(false)}
          onChange={(e) => {
            props.onChange(e.target.value);
            setShowList(true);
            setActiveIdx(0);
          }}
          onKeyDown={(e) => {
            if (!showList || matches.length === 0) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIdx((prev) => (prev + 1) % matches.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIdx((prev) => (prev - 1 + matches.length) % matches.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              const chosen = matches[activeIdx];
              if (chosen !== undefined) {
                props.onChange(`${chosen.name} <${chosen.email}>`);
                setShowList(false);
              }
            }
          }}
          placeholder="Recipient name or email..."
          className="min-w-0 flex-1 border-0 bg-transparent text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
        />
      </div>
      {showList && matches.length > 0 && (
        <div className="absolute right-5 left-[72px] z-20 mt-1 overflow-hidden rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] shadow-[var(--shadow-popover)]">
          {matches.map((c, idx) => (
            <button
              key={c.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                props.onChange(`${c.name} <${c.email}>`);
                setShowList(false);
              }}
              className={`flex w-full cursor-pointer items-center justify-between px-3 py-2 text-left text-[12.5px] ${
                idx === activeIdx ? "bg-surface-selected" : "hover:bg-surface-hover"
              }`}
            >
              <span className="font-medium text-ink">{c.name}</span>
              <span className="text-ink-muted">{c.email}</span>
            </button>
          ))}
        </div>
      )}
    </div>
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

  return (
    <>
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

      <ComposeToRow
        target={props.current.target}
        contacts={props.contacts}
        onChange={(target) => props.onUpdateCurrent({ target })}
      />

      <label className="flex h-[40px] items-center gap-3 border-b border-hairline px-5 text-[13px]">
        <span className="w-12 shrink-0 text-ink-muted">Subject</span>
        <input
          type="text"
          value={props.current.subject}
          onChange={(e) => props.onUpdateCurrent({ subject: e.target.value })}
          placeholder="Subject"
          className="min-w-0 flex-1 border-0 bg-transparent font-medium text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
        />
      </label>

      <div className="px-5 py-3">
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
        <input
          ref={props.fileInputRef}
          type="file"
          className="hidden"
          onChange={props.onFileChange}
        />
        {props.current.attachments.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {props.current.attachments.map((file) => (
              <AttachmentChip
                key={file.id}
                name={file.name}
                size={file.size}
                onRemove={() =>
                  props.onUpdateCurrent({
                    attachments: props.current.attachments.filter((i) => i.id !== file.id),
                  })
                }
              />
            ))}
          </div>
        )}
      </div>

      <ComposeFooterBar
        canSend={props.canSend}
        onFormat={props.onFormat}
        onAttachClick={() => props.fileInputRef.current?.click()}
        onDiscard={props.onDiscard}
        onSend={props.onSend}
      />
    </>
  );
}
