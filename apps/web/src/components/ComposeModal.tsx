import { useState } from "react";

import { OverlayShell } from "./ui/overlay-shell.tsx";

interface ComposeModalProps {
  readonly onClose: () => void;
}

export function ComposeModal({ onClose }: ComposeModalProps) {
  const [recipient, setRecipient] = useState("annelie@tidewell.co");
  const [subject, setSubject] = useState("Re: Q4 board deck: runway table updated");
  const [body, setBody] = useState(
    "Slides 6 and 9 look clean. Ready to walk through the runway table at 14:00.",
  );

  return (
    <OverlayShell onClose={onClose} title="New message" widthClass="w-[580px]">
      <header className="flex h-[50px] items-center justify-between border-b border-hairline px-5">
        <span className="text-[14.5px] font-semibold text-ink">New message</span>
        <span className="text-[12px] text-ink-muted">From dirk@tidewell.co</span>
      </header>

      <div className="px-5 py-3">
        <label className="flex items-center gap-3 border-b border-hairline py-2 text-[13.5px]">
          <span className="w-12 text-ink-muted">To</span>
          <input
            type="text"
            value={recipient}
            onChange={(event) => setRecipient(event.target.value)}
            className="min-w-0 flex-1 border-0 bg-transparent text-ink outline-none"
          />
        </label>
        <label className="flex items-center gap-3 border-b border-hairline py-2 text-[13.5px]">
          <span className="w-12 text-ink-muted">Subject</span>
          <input
            type="text"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            className="min-w-0 flex-1 border-0 bg-transparent font-medium text-ink outline-none"
          />
        </label>
        <textarea
          rows={6}
          aria-label="Message body"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          className="mt-3 w-full resize-none border-0 bg-transparent text-[14.5px] leading-6 text-ink outline-none"
        />
      </div>

      <footer className="flex items-center justify-between border-t border-hairline bg-surface-subtle px-5 py-3.5">
        <span className="text-[12px] text-ink-muted">Locked to dirk@tidewell.co</span>
        <div className="inline-flex items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="airdust-press h-9 cursor-pointer rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] px-3.5 text-[13.5px] font-medium text-ink hover:bg-surface-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onClose}
            className="airdust-press h-9 cursor-pointer rounded-[9px] bg-accent px-4 text-[13.5px] font-semibold text-white hover:bg-accent-deep"
          >
            Send
          </button>
        </div>
      </footer>
    </OverlayShell>
  );
}
