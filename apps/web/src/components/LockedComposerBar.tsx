import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from "react";

import type { MailReplyTargets } from "@airdust/contracts";
import { isSameShownMessage } from "@airdust/shared/mailMessageId";
import { labelRecipients } from "@airdust/shared/mailRecipients";

import { wrapSelection, type FormatKind } from "../lib/composeHelpers.ts";
import { MAY_HAVE_BEEN_SENT } from "../lib/heldMailActions.ts";
import { attachFiles, fileDropHandlers } from "../lib/outgoingFiles.ts";
import {
  isStarted,
  keepAnsweredMessage,
  newDraftId,
  releaseEmptyReply,
  type ReplyMode,
  type SavedReply,
  sendDraft,
  useIsAttaching,
  useIsSending,
  useSavedReply,
} from "../lib/savedDrafts.ts";
import type { AttachedFileItem } from "../lib/workspaceTypes.ts";
import { AttachedFilesRow } from "./AttachedFilesRow.tsx";
import { ComposerFooterRow } from "./ComposerFooterRow.tsx";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";

interface ComposerRecipients {
  readonly to: string;
  readonly cc: string;
  readonly replyMode: ReplyMode;
}

interface LockedComposerBarProps {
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
  readonly inputRef?: RefObject<HTMLTextAreaElement | null> | undefined;
  readonly onEnableSend?: (() => void) | undefined;
  readonly onSend: (
    text: string,
    recipients?: ComposerRecipients,
    attachments?: ReadonlyArray<AttachedFileItem>,
    sendId?: string,
  ) => Promise<boolean> | void;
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

function resizeTextarea(el: HTMLTextAreaElement | null): void {
  if (el === null) return;
  el.style.height = "auto";
  el.style.height = `${String(Math.min(160, Math.max(24, el.scrollHeight)))}px`;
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
  useEffect(() => releaseEmptyReply(draftKey), [draftKey]);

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

/** Account-locked multi-line reply & chat composer with inline formatting and send-gate toggle. */
export function LockedComposerBar({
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
  inputRef,
  onEnableSend,
  onSend,
}: LockedComposerBarProps) {
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = inputRef ?? internalRef;
  const { saved, submitting, isAttaching, updateReply, handleFiles } = useReplyDraft(
    draftKey,
    replyTargets,
    answeredItemId,
  );
  const { text: draft, replyMode, attachments } = saved;
  const onAttachFiles = acceptsFiles ? handleFiles : undefined;
  const isBlocked = disabled || sendBlocked || submitting || isAttaching;
  const canSubmit = !isBlocked && (draft.trim().length > 0 || attachments.length > 0);

  useLayoutEffect(() => resizeTextarea(textareaRef.current));

  const handleSubmit = () => {
    if (!canSubmit) return;
    void sendDraft(draftKey, async () => {
      const ok = await onSend(
        draft.trim(),
        replyTargets && resolveActiveRecipients(replyTargets, replyMode),
        attachments,
        saved.id,
      );
      if (ok !== false) saved.clearSent({ text: draft, attachments });
    });
  };

  return (
    <div className="mx-auto w-full max-w-[740px] px-10 pt-2 pb-[18px]">
      <div className="overflow-hidden rounded-[12px] border border-[var(--composer-border)] bg-[var(--composer-bg)] transition-colors focus-within:border-ink/40">
        {notice}
        {replyTargets !== undefined && (
          <ReplyScopeHeader
            targets={replyTargets}
            replyMode={replyMode}
            onModeChange={(mode) => updateReply({ replyMode: mode })}
          />
        )}
        <div
          className="px-3.5 pt-2.5 pb-2"
          {...(onAttachFiles !== undefined && fileDropHandlers(onAttachFiles))}
        >
          {saved.mayHaveBeenSent === true && (
            <p className="mb-2 text-[12.5px] text-danger">{MAY_HAVE_BEEN_SENT}</p>
          )}
          <textarea
            ref={textareaRef}
            rows={1}
            disabled={disabled}
            value={draft}
            onChange={(e) => updateReply({ text: e.target.value })}
            onKeyDown={(e) => {
              const sends = sendWithModifier ? e.metaKey || e.ctrlKey : !e.shiftKey;
              if (e.key === "Enter" && sends && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={placeholder}
            className="block max-h-[160px] min-h-[24px] w-full resize-none border-0 bg-transparent text-[14px] leading-[21px] text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none disabled:opacity-50"
          />
          <AttachedFilesRow
            files={attachments}
            isAttaching={isAttaching}
            onChange={(files) => updateReply({ attachments: files })}
          />
          <ComposerFooterRow
            onAttachFiles={onAttachFiles}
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
