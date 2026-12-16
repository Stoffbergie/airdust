import { ArrowUp } from "lucide-react";
import { useState } from "react";

interface LockedComposerBarProps {
  readonly placeholder: string;
  readonly lockedAccount: string;
  readonly onSend?: (text: string) => void;
}

export function LockedComposerBar({ placeholder, lockedAccount, onSend }: LockedComposerBarProps) {
  const [draft, setDraft] = useState("");
  const [sentNotice, setSentNotice] = useState(false);

  const handleSubmit = () => {
    const trimmed = draft.trim();
    if (trimmed.length === 0) {
      return;
    }
    onSend?.(trimmed);
    setDraft("");
    setSentNotice(true);
    window.setTimeout(() => setSentNotice(false), 2400);
  };

  return (
    <div className="mx-auto w-full max-w-[740px] px-10 pt-2 pb-6">
      <div className="flex items-center gap-3 rounded-[11px] border border-hairline-strong bg-surface-subtle px-3.5 py-2 focus-within:border-accent">
        <input
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              handleSubmit();
            }
          }}
          placeholder={sentNotice ? "Sent via local outbox · Undo available" : placeholder}
          className="min-w-0 flex-1 border-0 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-ink-muted"
        />
        <span className="shrink-0 text-[12px] text-ink-muted">{lockedAccount}</span>
        <button
          type="button"
          onClick={handleSubmit}
          aria-label="Send message"
          className={`airdust-press inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full ${
            draft.trim().length > 0
              ? "bg-accent text-white"
              : "bg-surface-selected text-ink-secondary"
          }`}
        >
          <ArrowUp size={14} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}
