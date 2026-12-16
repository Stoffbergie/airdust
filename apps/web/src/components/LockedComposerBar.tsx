import { ArrowUp } from "lucide-react";
import { useState, type RefObject } from "react";

import { SegmentedTabs } from "./ui/segmented-tabs.tsx";

interface LockedComposerBarProps {
  readonly placeholder: string;
  readonly lockedAccount: string;
  readonly replyRecipients?: ReadonlyArray<string> | undefined;
  readonly inputRef?: RefObject<HTMLInputElement | null> | undefined;
  readonly onSend: (text: string, recipients?: string) => void;
}

export function LockedComposerBar({
  placeholder,
  lockedAccount,
  replyRecipients,
  inputRef,
  onSend,
}: LockedComposerBarProps) {
  const [draft, setDraft] = useState("");
  const [replyMode, setReplyMode] = useState<"all" | "single">("all");
  const hasMultipleRecipients = replyRecipients !== undefined && replyRecipients.length > 1;

  let activeRecipients: string | undefined;
  if (replyRecipients !== undefined && replyRecipients.length > 0) {
    activeRecipients = replyMode === "all" ? replyRecipients.join(", ") : replyRecipients[0];
  }

  const handleSubmit = () => {
    const trimmed = draft.trim();
    if (trimmed.length === 0) {
      return;
    }
    onSend(trimmed, activeRecipients);
    setDraft("");
  };

  return (
    <div className="mx-auto w-full max-w-[740px] px-10 pt-2 pb-6">
      <div className="overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle transition-colors focus-within:border-ink/35">
        {replyRecipients !== undefined && replyRecipients.length > 0 && (
          <div className="flex items-center justify-between gap-2 border-b border-hairline px-3 py-1.5 text-[12px]">
            <div className="inline-flex min-w-0 items-center gap-2">
              {hasMultipleRecipients && (
                <SegmentedTabs
                  value={replyMode}
                  onChange={setReplyMode}
                  options={[
                    { value: "all", label: `Reply all · ${String(replyRecipients.length)}` },
                    { value: "single", label: "Reply" },
                  ]}
                  ariaLabel="Reply scope"
                  size="sm"
                />
              )}
              <span className="truncate text-ink-muted">{activeRecipients}</span>
            </div>
            <span className="shrink-0 text-[11.5px] text-ink-muted">{lockedAccount}</span>
          </div>
        )}
        <div className="flex items-center gap-3 px-3.5 py-2.5">
          <input
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={placeholder}
            className="min-w-0 flex-1 border-0 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-ink-muted"
          />
          {replyRecipients === undefined && (
            <span className="shrink-0 text-[12px] text-ink-muted">{lockedAccount}</span>
          )}
          <button
            type="button"
            disabled={draft.trim().length === 0}
            onClick={handleSubmit}
            aria-label="Send message"
            className={`airdust-press inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
              draft.trim().length > 0
                ? "cursor-pointer bg-accent text-accent-fg"
                : "cursor-not-allowed bg-surface-selected text-ink-muted"
            }`}
          >
            <ArrowUp size={14} strokeWidth={2.2} />
          </button>
        </div>
      </div>
    </div>
  );
}
