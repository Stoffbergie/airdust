import { AlignLeft, ExternalLink, Paperclip, Pencil, Users } from "lucide-react";
import { type RefObject, useRef, useState } from "react";

import type { OutboxItemView, OutboxPersonView } from "@airdust/contracts";
import { showAddress } from "@airdust/shared/automaticMail";

import { discardOutboxWithUndo } from "../lib/networkActions.ts";
import {
  canRunPrimaryOutboxAction,
  describeOutboxReason,
  isOutboxProblem,
  needsAllowSend,
  primaryOutboxActionLabel,
  sendFromOutbox,
} from "../lib/outboxLabels.ts";
import { useOutboxEditor } from "../lib/useOutboxEditor.ts";
import { ComposerTextBox } from "./ComposerTextBox.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { PaneDivider } from "./ui/pane-divider.tsx";

interface OutboxDetailPaneProps {
  readonly item: OutboxItemView;
  readonly isOffline: boolean;
  readonly isStayingOffline: boolean;
  readonly allowSend: boolean;
  readonly canEnableSend?: boolean | undefined;
  readonly canOpenConversation: boolean;
  readonly onTryNow: () => Promise<unknown>;
  readonly onStayOffline: (next: boolean) => Promise<unknown>;
  readonly onEnableSend: () => void;
  readonly onOpenConversation: (item: OutboxItemView) => void;
  readonly onEditMail: (item: OutboxItemView) => Promise<boolean>;
  readonly onCancelOutbox: (item: OutboxItemView) => void;
}

function initialsOf(name: string): string {
  const words = name
    .trim()
    .split(/[\s@._-]+/)
    .filter((word) => word.length > 0);
  if (words.length >= 2) return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || "?";
}

function RecipientsRow({
  people,
  fallbackTitle,
}: {
  readonly people: ReadonlyArray<OutboxPersonView>;
  readonly fallbackTitle: string;
}) {
  if (people.length === 0 && fallbackTitle.length === 0) return null;
  const single = people.length === 1 ? people[0] : undefined;
  return (
    <div className="flex items-start gap-3.5">
      <Users size={17} strokeWidth={1.85} className="mt-1 shrink-0 text-ink-muted" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        {people.length === 0 ? (
          <span className="text-[14px] font-medium text-ink">{fallbackTitle}</span>
        ) : (
          people.map((person) => (
            <span
              key={person.address ?? person.name}
              title={person.address}
              className="inline-flex items-center gap-2 rounded-full bg-surface-selected py-0.5 pr-3 pl-0.5 text-[13.5px] font-medium text-ink"
            >
              <AvatarBadge
                initials={initialsOf(person.name)}
                tint="a"
                senderEmail={person.address}
                size="sm"
              />
              <span className="truncate">{person.name}</span>
            </span>
          ))
        )}
        {single?.address !== undefined && showAddress(single.address) !== single.name && (
          <span title={single.address} className="truncate text-[13px] text-ink-muted">
            {showAddress(single.address)}
          </span>
        )}
      </div>
    </div>
  );
}

function FilesRow({ fileNames }: { readonly fileNames: ReadonlyArray<string> }) {
  if (fileNames.length === 0) return null;
  return (
    <div className="flex items-start gap-3.5">
      <Paperclip size={17} strokeWidth={1.85} className="mt-1 shrink-0 text-ink-muted" />
      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
        {fileNames.map((name) => (
          <span
            key={name}
            className="bg-surface rounded-[8px] border border-hairline px-2.5 py-1 text-[12.5px] font-medium text-ink-secondary"
          >
            {name}
          </span>
        ))}
      </div>
    </div>
  );
}

function OutboxDetailHeader(props: {
  readonly item: OutboxItemView;
  readonly busy: boolean;
  readonly canEditInComposer: boolean;
  readonly canOpenConversation: boolean;
  readonly onEditMail: () => void;
  readonly onOpenConversation: () => void;
}) {
  return (
    <header className="flex shrink-0 items-center justify-between gap-2 px-5 pt-5 pb-3">
      <h3 className="min-w-0 truncate text-[16px] font-semibold tracking-[-0.015em] text-ink">
        {props.item.subject || props.item.title || "Message"}
      </h3>
      <div className="flex shrink-0 items-center gap-1">
        {props.canEditInComposer && (
          <button
            type="button"
            disabled={props.busy}
            aria-label="Edit in composer"
            title="Edit in composer"
            onClick={props.onEditMail}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] px-2 text-[12.5px] font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-50"
          >
            <Pencil size={14} strokeWidth={1.8} />
            <span>Edit</span>
          </button>
        )}
        {props.canOpenConversation && (
          <button
            type="button"
            aria-label="Open the conversation"
            title="Open"
            onClick={props.onOpenConversation}
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink"
          >
            <ExternalLink size={16} strokeWidth={1.8} />
          </button>
        )}
      </div>
    </header>
  );
}

function OutboxFooter(props: {
  readonly item: OutboxItemView;
  readonly isOffline: boolean;
  readonly allowSend: boolean;
  readonly canEnableSend: boolean;
  readonly busy: boolean;
  readonly discardButtonRef: RefObject<HTMLButtonElement | null>;
  readonly onDiscard: () => void;
  readonly onPrimary: () => void;
}) {
  const { item, isOffline, allowSend, canEnableSend, busy } = props;
  const statusText = describeOutboxReason(item, isOffline, true);
  const problem = isOutboxProblem(item);
  const actionLabel = primaryOutboxActionLabel(item, { isOffline, allowSend, canEnableSend });
  const canPrimary =
    !busy && canRunPrimaryOutboxAction(item, { isOffline, allowSend, canEnableSend });
  return (
    <footer
      role="status"
      className="flex shrink-0 items-center gap-3 border-t border-hairline px-5 py-3.5"
    >
      <span className="inline-flex min-w-0 flex-1 items-start gap-2 text-[12.5px] leading-snug text-ink-secondary">
        {problem && !isOffline && (
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-flag" aria-hidden="true" />
        )}
        <span className="min-w-0 break-words">{statusText}</span>
      </span>
      <button
        ref={props.discardButtonRef}
        type="button"
        disabled={busy || item.state === "sending"}
        onClick={props.onDiscard}
        className="shrink-0 cursor-pointer rounded-[8px] px-2.5 py-1.5 text-[13.5px] font-semibold text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink disabled:cursor-default disabled:opacity-50"
      >
        Discard
      </button>
      <button
        type="button"
        disabled={!canPrimary}
        onClick={props.onPrimary}
        className="airdust-press inline-flex h-[34px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-accent px-4 text-[13.5px] font-semibold text-accent-fg enabled:hover:bg-accent-deep disabled:cursor-default disabled:opacity-50"
      >
        {actionLabel}
      </button>
    </footer>
  );
}

async function runOutboxPrimaryAction(props: OutboxDetailPaneProps): Promise<void> {
  if (props.isOffline) {
    if (props.isStayingOffline) await props.onStayOffline(false);
    else await props.onTryNow();
    return;
  }
  await sendFromOutbox(props.item.id, () => props.onCancelOutbox(props.item));
}

/** Right-hand detail panel for an Outbox item with in-place editing, Discard, and Send/Try again. */
export function OutboxDetailPane(props: OutboxDetailPaneProps) {
  const { item, isOffline, allowSend, canEnableSend = true } = props;
  const { written, handleChange, commitEdit, suppressFlush, resumeFlush } = useOutboxEditor(item);
  const [busy, setBusy] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const discardButtonRef = useRef<HTMLButtonElement>(null);
  const canEditInComposer =
    item.source === "mail" && item.state !== "sending" && item.state !== "sent";

  const runBusy = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const handlePrimary = async () => {
    if (!isOffline && !allowSend && needsAllowSend(item)) {
      if (canEnableSend) props.onEnableSend();
      return;
    }
    await runBusy(async () => {
      resumeFlush();
      if (await commitEdit()) await runOutboxPrimaryAction(props);
    });
  };

  const handleDiscard = () =>
    runBusy(async () => {
      suppressFlush();
      if (!(await discardOutboxWithUndo(item.id))) {
        resumeFlush();
        void commitEdit();
      }
    });
  const handleEditMail = () =>
    runBusy(async () => {
      resumeFlush();
      if (!(await commitEdit())) return;
      suppressFlush();
      if (!(await props.onEditMail(item))) resumeFlush();
    });

  return (
    <section
      aria-label="What goes out"
      className="airdust-side-pane relative flex w-[var(--chosen-side,clamp(300px,42%,440px))] max-w-[60%] shrink-0 flex-col border-l border-hairline bg-surface-subtle"
    >
      <OutboxDetailHeader
        item={item}
        busy={busy}
        canEditInComposer={canEditInComposer}
        canOpenConversation={props.canOpenConversation}
        onEditMail={() => void handleEditMail()}
        onOpenConversation={() => props.onOpenConversation(item)}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-3">
        <RecipientsRow people={item.people} fallbackTitle={item.title} />
        <FilesRow fileNames={item.fileNames} />
        <div
          className="flex items-start gap-3.5"
          onBlur={(event) => {
            if (event.relatedTarget === discardButtonRef.current) return;
            void commitEdit();
          }}
        >
          <AlignLeft size={17} strokeWidth={1.85} className="mt-1 shrink-0 text-ink-muted" />
          {item.canChange ? (
            <div className="min-w-0 flex-1">
              <ComposerTextBox
                boxRef={editorRef}
                written={written}
                accountId={item.accountId}
                label="Message"
                placeholder="Write a message"
                isDisabled={busy}
                takesFiles={false}
                className="focus-within:bg-surface min-h-[120px] rounded-[10px] text-[14.5px] leading-[1.6] focus:px-3 focus:py-2 focus:ring-1 focus:ring-hairline-strong"
                onChange={handleChange}
              />
            </div>
          ) : (
            <p className="min-w-0 flex-1 text-[14.5px] leading-[1.6] break-words whitespace-pre-wrap text-ink select-text">
              {item.text}
            </p>
          )}
        </div>
      </div>
      <OutboxFooter
        item={item}
        isOffline={isOffline}
        allowSend={allowSend}
        canEnableSend={canEnableSend}
        busy={busy}
        discardButtonRef={discardButtonRef}
        onDiscard={() => void handleDiscard()}
        onPrimary={() => void handlePrimary()}
      />
      <PaneDivider pane="side" label="Resize details" edge="left" />
    </section>
  );
}
