import { ArrowUp, Bold, Italic, Link2, List, Quote, ShieldOff } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import type { MailReplyTargets } from "@airdust/contracts";

import { wrapSelection, type FormatKind } from "../lib/composeHelpers.ts";
import { MAY_HAVE_BEEN_SENT } from "../lib/heldMailActions.ts";
import {
  releaseEmptyReply,
  type ReplyMode,
  sendDraft,
  useIsSending,
  useSavedReply,
} from "../lib/savedDrafts.ts";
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
  readonly replyTargets?: MailReplyTargets | undefined;
  readonly sendBlocked?: boolean | undefined;
  readonly inputRef?: RefObject<HTMLTextAreaElement | null> | undefined;
  readonly onEnableSend?: (() => void) | undefined;
  readonly onSend: (text: string, recipients?: ComposerRecipients) => Promise<boolean> | void;
}

function ReplyScopeHeader(props: {
  readonly targets: MailReplyTargets;
  readonly replyMode: ReplyMode;
  readonly onModeChange: (mode: ReplyMode) => void;
}) {
  const { targets, replyMode } = props;
  const { to, cc } = resolveActiveRecipients(targets, replyMode);
  const summary = `To ${describeRecipients({ to, cc })}`;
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

function ComposerFormatButtons({ onFormat }: { readonly onFormat: (kind: FormatKind) => void }) {
  const cls =
    "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-ink-muted hover:bg-surface-selected hover:text-ink";
  return (
    <div className="inline-flex items-center gap-0.5">
      <button type="button" aria-label="Bold" onClick={() => onFormat("bold")} className={cls}>
        <Bold size={13} strokeWidth={2.1} />
      </button>
      <button type="button" aria-label="Italic" onClick={() => onFormat("italic")} className={cls}>
        <Italic size={13} strokeWidth={2.1} />
      </button>
      <button
        type="button"
        aria-label="Bullet list"
        onClick={() => onFormat("bullet")}
        className={cls}
      >
        <List size={13} strokeWidth={2} />
      </button>
      <button type="button" aria-label="Quote" onClick={() => onFormat("quote")} className={cls}>
        <Quote size={13} strokeWidth={2} />
      </button>
      <button
        type="button"
        aria-label="Insert link"
        onClick={() => onFormat("link")}
        className={cls}
      >
        <Link2 size={13} strokeWidth={2} />
      </button>
    </div>
  );
}

function ComposerFooterRow(props: {
  readonly showFormatting: boolean;
  readonly hasReplyRecips: boolean;
  readonly lockedAccount: string;
  readonly allowSend: boolean;
  readonly canSubmit: boolean;
  readonly onFormat: (kind: FormatKind) => void;
  readonly onEnableSend?: (() => void) | undefined;
  readonly onSubmit: () => void;
}) {
  return (
    <div className="mt-2 flex items-center justify-between gap-2">
      <div className="inline-flex min-w-0 items-center gap-2">
        {props.showFormatting && <ComposerFormatButtons onFormat={props.onFormat} />}
        {!props.showFormatting && !props.hasReplyRecips && props.lockedAccount.length > 0 && (
          <span className="truncate text-[11.5px] text-ink-muted">{props.lockedAccount}</span>
        )}
      </div>
      <div className="inline-flex shrink-0 items-center gap-2">
        {!props.allowSend && props.onEnableSend !== undefined && (
          <button
            type="button"
            onClick={props.onEnableSend}
            className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] border border-hairline bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:border-hairline-strong hover:text-ink"
          >
            <ShieldOff size={11} aria-hidden="true" />
            <span>Sending off · Enable…</span>
          </button>
        )}
        <button
          type="button"
          disabled={!props.canSubmit}
          onClick={props.onSubmit}
          aria-label={props.allowSend ? "Send message" : "Stage message locally"}
          className={`airdust-press inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
            props.canSubmit
              ? "cursor-pointer bg-accent text-accent-fg"
              : "cursor-not-allowed bg-[var(--composer-idle-send)] text-ink-muted"
          }`}
        >
          <ArrowUp size={14} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}

function describeRecipients({ to, cc }: Pick<ComposerRecipients, "to" | "cc">): string {
  return cc.length > 0 ? `${to} · Cc ${cc}` : to;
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

/** Account-locked multi-line reply & chat composer with inline formatting and send-gate toggle. */
export function LockedComposerBar({
  draftKey,
  placeholder,
  lockedAccount,
  allowSend = false,
  disabled = false,
  showFormatting = false,
  sendWithModifier = false,
  replyTargets,
  sendBlocked = false,
  inputRef,
  onEnableSend,
  onSend,
}: LockedComposerBarProps) {
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = inputRef ?? internalRef;
  const saved = useSavedReply(draftKey);
  const { text: draft, replyMode } = saved;
  const submitting = useIsSending(draftKey);
  const updateReply = (patch: { readonly text?: string; readonly replyMode?: ReplyMode }) => {
    const chosen =
      replyTargets && resolveActiveRecipients(replyTargets, patch.replyMode ?? replyMode);
    saved.update({ ...patch, recipients: chosen && describeRecipients(chosen) });
  };
  const canSubmit = !disabled && !sendBlocked && !submitting && draft.trim().length > 0;

  useLayoutEffect(() => resizeTextarea(textareaRef.current));
  useEffect(() => releaseEmptyReply(draftKey), [draftKey]);

  const handleFormat = (kind: FormatKind) => {
    const el = textareaRef.current;
    const { nextBody, nextPos } = wrapSelection(
      draft,
      el?.selectionStart ?? draft.length,
      el?.selectionEnd ?? draft.length,
      kind,
    );
    updateReply({ text: nextBody });
    window.requestAnimationFrame(() => {
      if (el !== null) {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const handleSubmit = () => {
    if (!canSubmit) return;
    void sendDraft(draftKey, async () => {
      const ok = await onSend(
        draft.trim(),
        replyTargets && resolveActiveRecipients(replyTargets, replyMode),
      );
      if (ok !== false) saved.clearSent(draft);
    });
  };

  return (
    <div className="mx-auto w-full max-w-[740px] px-10 pt-2 pb-[18px]">
      <div className="overflow-hidden rounded-[12px] border border-[var(--composer-border)] bg-[var(--composer-bg)] transition-colors focus-within:border-ink/40">
        {replyTargets !== undefined && (
          <ReplyScopeHeader
            targets={replyTargets}
            replyMode={replyMode}
            onModeChange={(mode) => updateReply({ replyMode: mode })}
          />
        )}
        <div className="px-3.5 pt-2.5 pb-2">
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
          <ComposerFooterRow
            showFormatting={showFormatting}
            hasReplyRecips={replyTargets !== undefined}
            lockedAccount={lockedAccount}
            allowSend={allowSend}
            canSubmit={canSubmit}
            onFormat={handleFormat}
            onEnableSend={onEnableSend}
            onSubmit={handleSubmit}
          />
        </div>
      </div>
    </div>
  );
}
