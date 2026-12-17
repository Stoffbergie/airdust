import { ArrowUp, Bold, Italic, Link2, List, Quote, ShieldOff } from "lucide-react";
import { useRef, useState, type RefObject } from "react";

import { wrapSelection, type FormatKind } from "../lib/composeHelpers.ts";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";

interface LockedComposerBarProps {
  readonly placeholder: string;
  readonly lockedAccount: string;
  readonly allowSend?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly showFormatting?: boolean | undefined;
  readonly replyRecipients?: ReadonlyArray<string> | undefined;
  readonly inputRef?: RefObject<HTMLTextAreaElement | null> | undefined;
  readonly onEnableSend?: (() => void) | undefined;
  readonly onSend: (text: string, recipients?: string) => Promise<boolean> | void;
}

function ReplyScopeHeader(props: {
  readonly replyRecipients: ReadonlyArray<string>;
  readonly replyMode: "all" | "single";
  readonly onModeChange: (mode: "all" | "single") => void;
}) {
  if (props.replyRecipients.length <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-2 border-b border-[var(--composer-divider)] bg-[var(--composer-strip)] px-3 py-1.5 text-[12px]">
      <SegmentedTabs
        value={props.replyMode}
        onChange={props.onModeChange}
        options={[
          { value: "all", label: `Reply all · ${String(props.replyRecipients.length)}` },
          { value: "single", label: "Reply" },
        ]}
        ariaLabel="Reply scope"
        size="sm"
      />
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

function resolveActiveRecipients(
  replyRecipients: ReadonlyArray<string> | undefined,
  replyMode: "all" | "single",
): string | undefined {
  if (replyRecipients === undefined || replyRecipients.length === 0) return undefined;
  return replyMode === "all" ? replyRecipients.join(", ") : replyRecipients[0];
}

function resizeTextarea(el: HTMLTextAreaElement | null): void {
  if (el === null) return;
  el.style.height = "auto";
  el.style.height = `${String(Math.min(160, Math.max(24, el.scrollHeight)))}px`;
}

/** Account-locked multi-line reply & chat composer with inline formatting and send-gate toggle. */
export function LockedComposerBar({
  placeholder,
  lockedAccount,
  allowSend = false,
  disabled = false,
  showFormatting = false,
  replyRecipients,
  inputRef,
  onEnableSend,
  onSend,
}: LockedComposerBarProps) {
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = inputRef ?? internalRef;
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [replyMode, setReplyMode] = useState<"all" | "single">("all");
  const activeRecipients = resolveActiveRecipients(replyRecipients, replyMode);
  const hasReplyRecips = replyRecipients !== undefined && replyRecipients.length > 0;
  const canSubmit = !disabled && !submitting && draft.trim().length > 0;

  const handleFormat = (kind: FormatKind) => {
    const el = textareaRef.current;
    const { nextBody, nextPos } = wrapSelection(
      draft,
      el?.selectionStart ?? draft.length,
      el?.selectionEnd ?? draft.length,
      kind,
    );
    setDraft(nextBody);
    window.requestAnimationFrame(() => {
      if (el !== null) {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
        resizeTextarea(el);
      }
    });
  };

  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if (trimmed.length === 0 || disabled || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onSend(trimmed, activeRecipients);
      if (ok !== false) {
        setDraft("");
        window.requestAnimationFrame(() => resizeTextarea(textareaRef.current));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[740px] px-10 pt-2 pb-[18px]">
      <div className="overflow-hidden rounded-[12px] border border-[var(--composer-border)] bg-[var(--composer-bg)] transition-colors focus-within:border-ink/40">
        {hasReplyRecips && (
          <ReplyScopeHeader
            replyRecipients={replyRecipients}
            replyMode={replyMode}
            onModeChange={setReplyMode}
          />
        )}
        <div className="px-3.5 pt-2.5 pb-2">
          <textarea
            ref={textareaRef}
            rows={1}
            disabled={disabled}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              resizeTextarea(e.target);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={placeholder}
            className="block max-h-[160px] min-h-[24px] w-full resize-none border-0 bg-transparent text-[14px] leading-[21px] text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none disabled:opacity-50"
          />
          <ComposerFooterRow
            showFormatting={showFormatting}
            hasReplyRecips={hasReplyRecips}
            lockedAccount={lockedAccount}
            allowSend={allowSend}
            canSubmit={canSubmit}
            onFormat={handleFormat}
            onEnableSend={onEnableSend}
            onSubmit={() => void handleSubmit()}
          />
        </div>
      </div>
    </div>
  );
}
