import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";

import type { MailReplyTargets } from "@airdust/contracts";
import { isSameShownMessage } from "@airdust/shared/mailMessageId";
import { labelRecipients } from "@airdust/shared/mailRecipients";

import { CHAT_COLUMN } from "../lib/chatColumn.ts";
import { useIsAttaching, useIsSending } from "../lib/draftActivity.ts";
import { hasWords, readDraftText, toDraftText } from "../lib/draftText.ts";
import { MAY_HAVE_BEEN_SENT } from "../lib/heldMailActions.ts";
import { attachFiles } from "../lib/outgoingFiles.ts";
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
import { readWrittenDom } from "../lib/writtenDom.ts";
import { type ComposerFiles, MessageComposer } from "./MessageComposer.tsx";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";

const CHAT_LAYOUT = `pt-2 pb-5 ${CHAT_COLUMN}`;
const MAIL_LAYOUT = "mx-auto w-full max-w-[740px] px-6 pt-2 pb-5";

interface LockedComposerBarProps {
  readonly isChat?: boolean | undefined;
  readonly draftKey: string;
  /** Names the box for screen readers, such as "Message Annelie". */
  readonly label: string;
  /** The address a mail reply goes out from, which is always the one its thread arrived at. */
  readonly lockedAccount?: string | undefined;
  readonly allowSend: boolean;
  readonly replyTargets?: MailReplyTargets | undefined;
  readonly answeredItemId?: string | undefined;
  readonly sendBlocked?: boolean | undefined;
  readonly notice?: ReactNode;
  readonly signature?: ReactNode;
  readonly inputRef?: RefObject<HTMLDivElement | null> | undefined;
  readonly onEnableSend?: (() => void) | undefined;
  readonly onSend: SendReply;
}

function ReplyScopeHeader(props: {
  readonly targets: MailReplyTargets;
  readonly replyMode: ReplyMode;
  readonly lockedAccount: string | undefined;
  readonly onModeChange: (mode: ReplyMode) => void;
}) {
  const { targets, replyMode } = props;
  const { to, cc } = resolveActiveRecipients(targets, replyMode);
  const summary = labelRecipients({ to, cc });
  const hasReplyAll = targets.replyAllCc.length > 0 || targets.replyAllTo !== targets.reply;
  return (
    <div className="flex items-center gap-3 px-3 pt-2.5 text-[13px]">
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
        <span className="shrink-0 text-ink-muted">Not downloaded, others unknown</span>
      )}
      {props.lockedAccount !== undefined && (
        <span className="ml-auto max-w-[45%] shrink-0 truncate text-ink-muted">
          from {props.lockedAccount}
        </span>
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

/**
 * Leaves the box a moment after a reply went out, unless something is typed or sent by then, or
 * another conversation has its place.
 */
function useLeaveAfterSend() {
  const timerRef = useRef<number>(undefined);
  const isShownRef = useRef(true);
  useEffect(() => {
    isShownRef.current = true;
    return () => {
      isShownRef.current = false;
      window.clearTimeout(timerRef.current);
    };
  }, []);
  return {
    stay: () => window.clearTimeout(timerRef.current),
    leaveSoon: (boxRef: RefObject<HTMLElement | null>, textInBox: string) => {
      if (!isShownRef.current) return;
      timerRef.current = window.setTimeout(() => {
        const box = boxRef.current;
        if (box !== null && toDraftText(readWrittenDom(box)).text === textInBox) box.blur();
      }, TYPING_PAUSE_MS);
    },
  };
}

/**
 * The composer of one conversation, tied to its unfinished text. A mail reply always goes out from
 * the account its thread arrived in.
 */
export function LockedComposerBar(props: LockedComposerBarProps) {
  const { isChat = false, draftKey, replyTargets, onSend } = props;
  const internalRef = useRef<HTMLDivElement>(null);
  const boxRef = props.inputRef ?? internalRef;
  const { stay, leaveSoon } = useLeaveAfterSend();
  const [sentCount, setSentCount] = useState(0);
  const { saved, submitting, isAttaching, updateReply, handleFiles } = useReplyDraft(
    draftKey,
    replyTargets,
    props.answeredItemId,
  );
  const { text, replyMode, attachments } = saved;
  const written = useMemo(
    () => readDraftText({ text, written: saved.written }, isChat ? "plain" : "markdown"),
    [text, saved.written, isChat],
  );
  const isBlocked = props.sendBlocked === true || submitting || isAttaching;
  const canSubmit = !isBlocked && (hasWords(written) || attachments.length > 0);

  const handleSubmit = () => {
    if (!canSubmit) return;
    boxRef.current?.focus();
    stay();
    setSentCount(sentCount + 1);
    if (isChat) {
      void sendChatText(draftKey, saved, onSend);
      return;
    }
    void sendMailReply(draftKey, {
      recipients: replyTargets && resolveActiveRecipients(replyTargets, replyMode),
      onSend,
      onSent: (textInBox) => leaveSoon(boxRef, textInBox),
    });
  };
  const files: ComposerFiles = {
    attached: attachments,
    isAttaching,
    onAttach: handleFiles,
    onChange: (next) => updateReply({ attachments: next }),
  };

  return (
    <div className={`airdust-message-box ${isChat ? CHAT_LAYOUT : MAIL_LAYOUT}`}>
      <MessageComposer
        boxRef={boxRef}
        messageKey={`${draftKey}:${String(sentCount)}`}
        label={props.label}
        placeholder="Write a reply"
        written={written}
        onChange={(next) => updateReply(toDraftText(next))}
        sendKey={isChat ? "enter" : "modifier-enter"}
        allowSend={props.allowSend}
        canSend={canSubmit}
        onSend={handleSubmit}
        onEnableSend={props.onEnableSend}
        files={isChat ? undefined : files}
        top={
          <>
            {props.notice}
            {replyTargets !== undefined && (
              <ReplyScopeHeader
                targets={replyTargets}
                replyMode={replyMode}
                lockedAccount={props.lockedAccount}
                onModeChange={(mode) => updateReply({ replyMode: mode })}
              />
            )}
            {saved.mayHaveBeenSent === true && (
              <p className="px-4 pt-2.5 text-[12.5px] text-danger">{MAY_HAVE_BEEN_SENT}</p>
            )}
          </>
        }
        below={props.signature}
      />
    </div>
  );
}
