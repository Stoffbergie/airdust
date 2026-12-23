import { Bold, Italic, Link2, List, Paperclip, Quote, Trash2, Underline } from "lucide-react";

import type { FormatKind } from "../lib/composeHelpers.ts";
import { ActionButton } from "./ui/action-button.tsx";

/** Compose formatting toolbar and send bar matching Doop `12` (`50px` footer). */
export function ComposeFooterBar(props: {
  readonly canSend: boolean;
  readonly onFormat: (kind: FormatKind) => void;
  readonly onAttachClick: () => void;
  readonly onDiscard: () => void;
  readonly onSend: () => void;
}) {
  const iconCls =
    "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink";
  return (
    <footer className="flex h-[50px] shrink-0 items-center justify-between border-t border-hairline bg-surface-subtle px-4">
      <div className="inline-flex items-center gap-0.5">
        <button
          type="button"
          aria-label="Bold"
          onClick={() => props.onFormat("bold")}
          className={iconCls}
        >
          <Bold size={14} strokeWidth={2.1} />
        </button>
        <button
          type="button"
          aria-label="Italic"
          onClick={() => props.onFormat("italic")}
          className={iconCls}
        >
          <Italic size={14} strokeWidth={2.1} />
        </button>
        <button
          type="button"
          aria-label="Underline"
          onClick={() => props.onFormat("underline")}
          className={iconCls}
        >
          <Underline size={14} strokeWidth={2.1} />
        </button>
        <button
          type="button"
          aria-label="Bullet list"
          onClick={() => props.onFormat("bullet")}
          className={iconCls}
        >
          <List size={14} strokeWidth={2} />
        </button>
        <button
          type="button"
          aria-label="Quote"
          onClick={() => props.onFormat("quote")}
          className={iconCls}
        >
          <Quote size={14} strokeWidth={2} />
        </button>
        <button
          type="button"
          aria-label="Insert link"
          onClick={() => props.onFormat("link")}
          className={iconCls}
        >
          <Link2 size={14} strokeWidth={2} />
        </button>
        <button
          type="button"
          aria-label="Attach file"
          onClick={props.onAttachClick}
          className={iconCls}
        >
          <Paperclip size={14} strokeWidth={2} />
        </button>
      </div>
      <div className="inline-flex items-center gap-2">
        <button
          type="button"
          aria-label="Discard draft"
          onClick={props.onDiscard}
          className={`${iconCls} hover:text-danger`}
        >
          <Trash2 size={14} strokeWidth={1.9} />
        </button>
        <ActionButton tone="primary" size="md" disabled={!props.canSend} onClick={props.onSend}>
          <span>Send</span>
          <span className="text-[11px] opacity-65">⌘↩</span>
        </ActionButton>
      </div>
    </footer>
  );
}
