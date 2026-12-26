import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useRef } from "react";

import type { MailReplyTargets } from "@airdust/contracts";
import { isSameShownMessage } from "@airdust/shared/mailMessageId";
import { labelRecipients } from "@airdust/shared/mailRecipients";

import { CHAT_COLUMN } from "../lib/chatColumn.ts";
import { wrapSelection, type FormatKind } from "../lib/composeHelpers.ts";
import { useIsAttaching, useIsSending } from "../lib/draftActivity.ts";
import { MAY_HAVE_BEEN_SENT } from "../lib/heldMailActions.ts";
import { attachFiles, fileDropHandlers } from "../lib/outgoingFiles.ts";
import {
  isStarted,
  keepAnsweredMessage,
  newDraftId,
  releaseEmptyReply,
  type ReplyMode,
  type SavedReply,
  useSavedReply,
} from "../lib/savedDrafts.ts";
import {
  type ComposerRecipients,
  restoreWaitingTexts,
  sendChatText,
  sendMailReply,
  type SendReply,
} from "../lib/sendReply.ts";
import { TYPING_PAUSE_MS } from "../lib/useSingleKeyShortcuts.ts";
import { AttachedFilesRow } from "./AttachedFilesRow.tsx";
import { ComposerFooterRow } from "./ComposerFooterRow.tsx";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";

const FRAME =
  "overflow-hidden rounded-[12px] border border-[var(--composer-border)] bg-[var(--composer-bg)] transition-colors focus-within:border-ink/40";
/** The box for a chat is one line high and starts on the edge of the messages above it. */
const CHAT_LAYOUT = {
  column: CHAT_COLUMN,
  frame: `@container ml-10 ${FRAME}`,
  field: "flex items-end gap-3 py-2 pr-2 pl-3.5",
};
const MAIL_LAYOUT = {
  column: "mx-auto w-full max-w-[740px] px-10",
  frame: FRAME,
  field: "px-3.5 pt-2.5 pb-2",
};

interface LockedComposerBarProps {
  readonly isChat?: boolean | undefined;
  readonly draftKey: string;
  readonly placeholder: string;
  readonly lockedAccount: string;
  readonly allowSend?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly showFormatting?: boolean | undefined;
  readonly sendWithModifier?: boolean | undefined;
  readonly acceptsFiles?: boolean | undefined;
  readonly replyTargets?: MailReplyTargets | undefined;
  readonly answeredItemId?: string | undefined;
  readonly sendBlocked?: boolean | undefined;
  readonly notice?: ReactNode;
  readonly signature?: ReactNode;
  readonly inputRef?: RefObject<HTMLTextAreaElement | null> | undefined;
  readonly onEnableSend?: (() => void) | undefined;
  readonly onSend: SendReply;
}

function ReplyScopeHeader(props: {
  readonly targets: MailReplyTargets;
  readonly replyMode: ReplyMode;
  readonly onModeChange: (mode: ReplyMode) => void;
}) {
  const { targets, replyMode } = props;
  const { to, cc } = resolveActiveRecipients(targets, replyMode);
  const summary = labelRecipients({ to, cc });
  const hasReplyAll = targets.replyAllCc.length > 0 || targets.replyAllTo !== targets.reply;
  return (
    <div className="flex items-center gap-3 border-b border-[var(--composer-divider)] bg-[var(--composer-strip)] px-3 py-1.5 text-[12px]">
      {hasReplyAll && (
        <SegmentedTabs
          value={replyMode}
          onChange={props.onModeChange}
          options={[
            { value: "all", label: `Reply all · ${String(targets.replyAllCount)}` },
            { value: "single", label: "Reply" },
          ]}
          ariaLabel="Reply scope"
          size="sm"
        />
      )}
      <span className="min-w-0 truncate text-ink-muted" title={summary}>
        {summary}
      </span>
      {targets.isSenderOnly === true && (
        <span className="ml-auto shrink-0 text-ink-muted">Not downloaded, others unknown</span>
      )}
    </div>
  );
}

function resolveActiveRecipients(
  targets: MailReplyTargets,
  replyMode: ReplyMode,
): ComposerRecipients {
  if (replyMode === "single") return { to: targets.reply, cc: "", replyMode };
  return { to: targets.replyAllTo, cc: targets.replyAllCc, replyMode };
}

function formatSelection(
  el: HTMLTextAreaElement | null,
  draft: string,
  kind: FormatKind,
  onChange: (nextText: string) => void,
): void {
  const { nextBody, nextPos } = wrapSelection(
    draft,
    el?.selectionStart ?? draft.length,
    el?.selectionEnd ?? draft.length,
    kind,
  );
  onChange(nextBody);
  window.requestAnimationFrame(() => {
    if (el !== null) {
      el.focus();
      el.setSelectionRange(nextPos, nextPos);
    }
  });
}

/** The unfinished reply in this box: its text, files and recipients, and whether it is on its way. */
function useReplyDraft(
  draftKey: string,
  targets: MailReplyTargets | undefined,
  answeredItemId: string | undefined,
) {
  const saved = useSavedReply(draftKey, answeredItemId);
  const submitting = useIsSending(draftKey);
  const isAttaching = useIsAttaching(saved.id ?? "");
  useEffect(() => {
    restoreWaitingTexts(draftKey);
    releaseEmptyReply(draftKey);
  }, [draftKey]);

  const labelTargets = (replyMode: ReplyMode) =>
    targets && labelRecipients(resolveActiveRecipients(targets, replyMode));
  const recipients = labelTargets(saved.replyMode);
  const isKept = isSameShownMessage(saved.answeredItemId ?? "", answeredItemId ?? "");
  const needsMessage = isStarted(saved) && !isKept;
  useEffect(() => {
    if (needsMessage) keepAnsweredMessage(draftKey, answeredItemId, recipients);
  }, [needsMessage, draftKey, answeredItemId, recipients]);

  const updateReply = (patch: Partial<SavedReply>) => {
    const label = labelTargets(patch.replyMode ?? saved.replyMode);
    saved.update(label === undefined ? patch : { ...patch, recipients: label });
  };
  const handleFiles = (files: ReadonlyArray<File>) => {
    if (submitting) return;
    const id = saved.id ?? newDraftId("reply");
    void attachFiles({ id, attachments: saved.attachments }, files, {
      keepDraft: () => updateReply({ id }),
      addFiles: (added) => saved.addFiles(id, added),
    });
  };
  return { saved, submitting, isAttaching, updateReply, handleFiles };
}

function isSendKey(event: KeyboardEvent, needsModifier: boolean): boolean {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return false;
  return needsModifier ? event.metaKey || event.ctrlKey : !event.shiftKey;
}

function ReplyTextarea(props: {
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  readonly text: string;
  readonly disabled: boolean;
  readonly placeholder: string;
  readonly sendWithModifier: boolean;
  readonly onChange: (text: string) => void;
  readonly onSubmit: () => void;
}) {
  return (
    <textarea
      ref={props.inputRef}
      rows={1}
      disabled={props.disabled}
      value={props.text}
      onChange={(e) => props.onChange(e.target.value)}
      onKeyDown={(e) => {
        const leaves = props.sendWithModifier && e.key === "Escape" && !e.nativeEvent.isComposing;
        if (leaves) e.currentTarget.blur();
        if (!isSendKey(e, props.sendWithModifier)) return;
        e.preventDefault();
        if (!e.repeat) props.onSubmit();
      }}
      aria-label={props.placeholder}
      placeholder={props.placeholder}
      className="block field-sizing-content max-h-[160px] min-h-[24px] w-full min-w-0 resize-none border-0 bg-transparent text-[14px] leading-[21px] text-ink outline-none placeholder:text-ink-muted placeholder-shown:overflow-hidden placeholder-shown:whitespace-nowrap focus-visible:outline-none disabled:opacity-50"
    />
  );
}

/** Leaves the box a moment after a reply went out, unless something is typed or sent by then. */
function useLeaveAfterSend() {
  const timerRef = useRef<number>(undefined);
  return {
    stay: () => window.clearTimeout(timerRef.current),
    leaveSoon: (box: HTMLTextAreaElement | null, textInBox: string) => {
      timerRef.current = window.setTimeout(() => {
        if (box?.value === textInBox) box.blur();
      }, TYPING_PAUSE_MS);
    },
  };
}

/** Account-locked multi-line reply & chat composer with inline formatting and send-gate toggle. */
export function LockedComposerBar({
  isChat = false,
  draftKey,
  placeholder,
  lockedAccount,
  allowSend = false,
  disabled = false,
  showFormatting = false,
  sendWithModifier = false,
  acceptsFiles = false,
  replyTargets,
  answeredItemId,
  sendBlocked = false,
  notice,
  signature,
  inputRef,
  onEnableSend,
  onSend,
}: LockedComposerBarProps) {
  const layout = isChat ? CHAT_LAYOUT : MAIL_LAYOUT;
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = inputRef ?? internalRef;
  const { stay, leaveSoon } = useLeaveAfterSend();
  const { saved, submitting, isAttaching, updateReply, handleFiles } = useReplyDraft(
    draftKey,
    replyTargets,
    answeredItemId,
  );
  const { text: draft, replyMode, attachments } = saved;
  const onAttachFiles = acceptsFiles ? handleFiles : undefined;
  const isBlocked = disabled || sendBlocked || submitting || isAttaching;
  const canSubmit = !isBlocked && (draft.trim().length > 0 || attachments.length > 0);

  const handleSubmit = () => {
    if (!canSubmit) return;
    const box = textareaRef.current;
    box?.focus();
    stay();
    if (isChat) {
      void sendChatText(draftKey, saved, onSend);
      return;
    }
    void sendMailReply(draftKey, {
      recipients: replyTargets && resolveActiveRecipients(replyTargets, replyMode),
      onSend,
      onSent: (textInBox) => leaveSoon(box, textInBox),
    });
  };

  return (
    <div className={`airdust-message-box pt-2 pb-[18px] ${layout.column}`}>
      <div className={layout.frame}>
        {notice}
        {replyTargets !== undefined && (
          <ReplyScopeHeader
            targets={replyTargets}
            replyMode={replyMode}
            onModeChange={(mode) => updateReply({ replyMode: mode })}
          />
        )}
        <div
          className={layout.field}
          {...(onAttachFiles !== undefined && fileDropHandlers(onAttachFiles))}
        >
          {saved.mayHaveBeenSent === true && (
            <p className="mb-2 text-[12.5px] text-danger">{MAY_HAVE_BEEN_SENT}</p>
          )}
          <ReplyTextarea
            inputRef={textareaRef}
            text={draft}
            disabled={disabled}
            placeholder={placeholder}
            sendWithModifier={sendWithModifier}
            onChange={(text) => updateReply({ text })}
            onSubmit={handleSubmit}
          />
          {signature}
          <AttachedFilesRow
            files={attachments}
            isAttaching={isAttaching}
            onChange={(files) => updateReply({ attachments: files })}
          />
          <ComposerFooterRow
            onAttachFiles={onAttachFiles}
            isInline={isChat}
            showFormatting={showFormatting}
            hasReplyRecips={replyTargets !== undefined}
            lockedAccount={lockedAccount}
            allowSend={allowSend}
            canSubmit={canSubmit}
            onFormat={(kind) =>
              formatSelection(textareaRef.current, draft, kind, (text) => updateReply({ text }))
            }
            onEnableSend={onEnableSend}
            onSubmit={handleSubmit}
          />
        </div>
      </div>
    </div>
  );
}
