import { toast } from "@ui-sdk/react/toast";
import { AlignLeft, Paperclip, Users } from "lucide-react";

import { hideGeneratedAddresses } from "@airdust/shared/automaticMail";

import { discardLocalDraftWithUndo, type LocalDraftEntry } from "../lib/savedDraftEntries.ts";
import { PaneDivider } from "./ui/pane-divider.tsx";

async function copyDraftText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch {
    toast("Could not copy the text");
  }
}

/** Right-hand detail panel for an unfinished local email or reply draft in Outbox. */
export function OutboxDraftPane(props: {
  readonly draft: LocalDraftEntry;
  readonly onOpen: (draft: LocalDraftEntry) => void;
}) {
  const { draft } = props;
  return (
    <section
      aria-label="Unfinished draft"
      className="airdust-side-pane relative flex w-[var(--chosen-side,clamp(300px,42%,440px))] max-w-[60%] shrink-0 flex-col border-l border-hairline bg-surface-subtle"
    >
      <header className="flex shrink-0 items-center justify-between gap-3 px-5 pt-5 pb-3">
        <h3 className="min-w-0 truncate text-[16px] font-semibold tracking-[-0.015em] text-ink">
          {draft.title}
        </h3>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-3">
        {draft.recipients.length > 0 && (
          <div className="flex items-start gap-3.5">
            <Users size={17} strokeWidth={1.85} className="mt-1 shrink-0 text-ink-muted" />
            <span
              title={draft.recipients}
              className="min-w-0 flex-1 text-[14px] font-medium break-words text-ink"
            >
              {hideGeneratedAddresses(draft.recipients)}
            </span>
          </div>
        )}
        {draft.fileNames.length > 0 && (
          <div className="flex items-start gap-3.5">
            <Paperclip size={17} strokeWidth={1.85} className="mt-1 shrink-0 text-ink-muted" />
            <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {draft.fileNames.map((name) => (
                <span
                  key={name}
                  className="bg-surface rounded-[8px] border border-hairline px-2.5 py-1 text-[12.5px] font-medium text-ink-secondary"
                >
                  {name}
                </span>
              ))}
            </div>
          </div>
        )}
        <div className="flex items-start gap-3.5">
          <AlignLeft size={17} strokeWidth={1.85} className="mt-1 shrink-0 text-ink-muted" />
          <p className="min-w-0 flex-1 text-[14.5px] leading-[1.6] break-words whitespace-pre-wrap text-ink select-text">
            {draft.preview}
          </p>
        </div>
      </div>
      <footer className="flex shrink-0 items-center gap-3 border-t border-hairline px-5 py-3.5">
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-secondary">
          Not finished
        </span>
        <button
          type="button"
          onClick={() => discardLocalDraftWithUndo(draft)}
          className="cursor-pointer rounded-[8px] px-2.5 py-1.5 text-[13.5px] font-semibold text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink"
        >
          Discard
        </button>
        {draft.canOpen ? (
          <button
            type="button"
            onClick={() => props.onOpen(draft)}
            className="airdust-press inline-flex h-[34px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-accent px-4 text-[13.5px] font-semibold text-accent-fg hover:bg-accent-deep"
          >
            Open
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void copyDraftText(draft.preview)}
            className="airdust-press inline-flex h-[34px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-accent px-4 text-[13.5px] font-semibold text-accent-fg hover:bg-accent-deep"
          >
            Copy text
          </button>
        )}
      </footer>
      <PaneDivider pane="side" label="Resize details" edge="left" />
    </section>
  );
}
