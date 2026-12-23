import { ArrowUp, Bold, Italic, Link2, List, Paperclip, Quote, ShieldOff } from "lucide-react";
import { useRef } from "react";

import type { FormatKind } from "../lib/composeHelpers.ts";

const FORMAT_BUTTON =
  "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-ink-muted hover:bg-surface-selected hover:text-ink";

function ComposerFormatButtons({ onFormat }: { readonly onFormat: (kind: FormatKind) => void }) {
  return (
    <div className="inline-flex items-center gap-0.5">
      <button
        type="button"
        aria-label="Bold"
        onClick={() => onFormat("bold")}
        className={FORMAT_BUTTON}
      >
        <Bold size={13} strokeWidth={2.1} />
      </button>
      <button
        type="button"
        aria-label="Italic"
        onClick={() => onFormat("italic")}
        className={FORMAT_BUTTON}
      >
        <Italic size={13} strokeWidth={2.1} />
      </button>
      <button
        type="button"
        aria-label="Bullet list"
        onClick={() => onFormat("bullet")}
        className={FORMAT_BUTTON}
      >
        <List size={13} strokeWidth={2} />
      </button>
      <button
        type="button"
        aria-label="Quote"
        onClick={() => onFormat("quote")}
        className={FORMAT_BUTTON}
      >
        <Quote size={13} strokeWidth={2} />
      </button>
      <button
        type="button"
        aria-label="Insert link"
        onClick={() => onFormat("link")}
        className={FORMAT_BUTTON}
      >
        <Link2 size={13} strokeWidth={2} />
      </button>
    </div>
  );
}

function AttachButton({ onFiles }: { readonly onFiles: (files: ReadonlyArray<File>) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        aria-label="Attach file"
        onClick={() => inputRef.current?.click()}
        className={FORMAT_BUTTON}
      >
        <Paperclip size={13} strokeWidth={2} />
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </>
  );
}

/** The buttons under the reply and chat box: formatting, files and send. */
export function ComposerFooterRow(props: {
  /** Beside the text instead of under it. */
  readonly isInline: boolean;
  readonly showFormatting: boolean;
  readonly hasReplyRecips: boolean;
  readonly lockedAccount: string;
  readonly allowSend: boolean;
  readonly canSubmit: boolean;
  readonly onAttachFiles?: ((files: ReadonlyArray<File>) => void) | undefined;
  readonly onFormat: (kind: FormatKind) => void;
  readonly onEnableSend?: (() => void) | undefined;
  readonly onSubmit: () => void;
}) {
  const [leftGroup, rightGroup] = props.hasReplyRecips
    ? ["shrink-0", "min-w-0"]
    : ["min-w-0", "shrink-0"];
  return (
    <div
      className={`flex items-center justify-between gap-2 ${props.isInline ? "h-7 shrink-0" : "@container mt-2"}`}
    >
      <div className={`inline-flex items-center gap-2 ${leftGroup}`}>
        {props.showFormatting && <ComposerFormatButtons onFormat={props.onFormat} />}
        {props.onAttachFiles !== undefined && <AttachButton onFiles={props.onAttachFiles} />}
        {!props.showFormatting && !props.hasReplyRecips && props.lockedAccount.length > 0 && (
          <span className="truncate text-[11.5px] text-ink-muted">{props.lockedAccount}</span>
        )}
      </div>
      <div className={`inline-flex items-center gap-2 ${rightGroup}`}>
        {props.hasReplyRecips && (
          <span className="truncate text-[11.5px] text-ink-muted" title={props.lockedAccount}>
            {props.lockedAccount}
          </span>
        )}
        {!props.allowSend && props.onEnableSend !== undefined && (
          <button
            type="button"
            onClick={props.onEnableSend}
            aria-label="Sending off · Enable…"
            title="Sending is off"
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[6px] border border-hairline bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:border-hairline-strong hover:text-ink"
          >
            <ShieldOff size={11} aria-hidden="true" />
            <span>
              <span className="@max-[400px]:hidden">Sending off · </span>Enable…
            </span>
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
