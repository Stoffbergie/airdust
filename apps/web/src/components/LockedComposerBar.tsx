import { ArrowUp } from "lucide-react";
import { useState, type RefObject } from "react";

import { SegmentedTabs } from "./ui/segmented-tabs.tsx";

interface LockedComposerBarProps {
  readonly placeholder: string;
  readonly lockedAccount: string;
  readonly allowSend?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly replyRecipients?: ReadonlyArray<string> | undefined;
  readonly inputRef?: RefObject<HTMLInputElement | null> | undefined;
  readonly onSend: (text: string, recipients?: string) => Promise<boolean> | void;
}

function ReplyScopeHeader(props: {
  readonly replyRecipients: ReadonlyArray<string>;
  readonly replyMode: "all" | "single";
  readonly activeRecipients: string | undefined;
  readonly lockedAccount: string;
  readonly onModeChange: (mode: "all" | "single") => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-[var(--composer-divider)] bg-[var(--composer-strip)] px-3 py-1.5 text-[12px]">
      <div className="inline-flex min-w-0 items-center gap-2">
        {props.replyRecipients.length > 1 && (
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
        )}
        <span className="truncate text-ink-muted">{props.activeRecipients}</span>
      </div>
      <span className="shrink-0 text-[11.5px] text-ink-muted">{props.lockedAccount}</span>
    </div>
  );
}

function resolveActiveRecipients(
  replyRecipients: ReadonlyArray<string> | undefined,
  replyMode: "all" | "single",
): string | undefined {
  if (replyRecipients === undefined || replyRecipients.length === 0) {
    return undefined;
  }
  return replyMode === "all" ? replyRecipients.join(", ") : replyRecipients[0];
}

/** Account-locked inline reply & chat composer matching Doop `01` / `01b` surface hierarchy. */
export function LockedComposerBar({
  placeholder,
  lockedAccount,
  allowSend = false,
  disabled = false,
  replyRecipients,
  inputRef,
  onSend,
}: LockedComposerBarProps) {
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [replyMode, setReplyMode] = useState<"all" | "single">("all");
  const activeRecipients = resolveActiveRecipients(replyRecipients, replyMode);
  const hasReplyRecips = replyRecipients !== undefined && replyRecipients.length > 0;
  const canSubmit = !disabled && !submitting && draft.trim().length > 0;

  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if (trimmed.length === 0 || disabled || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onSend(trimmed, activeRecipients);
      if (ok !== false) {
        setDraft("");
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
            activeRecipients={activeRecipients}
            lockedAccount={lockedAccount}
            onModeChange={setReplyMode}
          />
        )}
        <div className="flex items-center gap-3 px-3.5 py-2.5">
          <input
            ref={inputRef}
            type="text"
            disabled={disabled}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={placeholder}
            className="min-w-0 flex-1 border-0 bg-transparent text-[14px] leading-[21px] text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none disabled:opacity-50"
          />
          <div className="inline-flex shrink-0 items-center gap-2">
            {!hasReplyRecips && lockedAccount.length > 0 && (
              <span className="text-[12px] text-ink-muted">{lockedAccount}</span>
            )}
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleSubmit()}
              aria-label={allowSend ? "Send message" : "Stage message locally"}
              className={`airdust-press inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                canSubmit
                  ? "cursor-pointer bg-accent text-accent-fg"
                  : "cursor-not-allowed bg-[var(--composer-idle-send)] text-ink-muted"
              }`}
            >
              <ArrowUp size={14} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
