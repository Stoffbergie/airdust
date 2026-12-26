import {
  type ClipboardEvent,
  type DragEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
} from "react";

import type { WrittenText } from "@airdust/contracts";

import { hasWords, isSameDraftText, toDraftText } from "../lib/draftText.ts";
import { isPastedText } from "../lib/outgoingFiles.ts";
import { readTransfer, readWrittenDom, renderWritten } from "../lib/writtenDom.ts";
import { insertWritten, moveCursorToEnd, startListAfterDash } from "../lib/writtenEditing.ts";

const TEXT_STYLE =
  "text-[15px] leading-6 whitespace-pre-wrap text-ink outline-none [overflow-wrap:anywhere] focus-visible:outline-none [&_a]:cursor-text [&_a]:underline [&_a]:decoration-hairline-strong [&_a]:underline-offset-[3px] [&_blockquote]:border-l-2 [&_blockquote]:border-hairline-strong [&_blockquote]:pl-3 [&_blockquote]:text-ink-secondary [&_ul]:list-disc [&_ul]:pl-5 [&_img]:mx-px [&_img]:inline-block [&_img]:h-[22px] [&_img]:align-[-.3em]";

/** Shows a text that was changed elsewhere. What was typed here is in the box already. */
function useShownText(
  boxRef: RefObject<HTMLDivElement | null>,
  written: WrittenText,
  accountId: string | undefined,
): void {
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    if (isSameDraftText(toDraftText(readWrittenDom(box)), toDraftText(written))) return;
    box.replaceChildren(renderWritten(written, accountId));
    if (document.activeElement === box) moveCursorToEnd(box);
  }, [boxRef, written, accountId]);
}

function useTypedLists(boxRef: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    const onBeforeInput = (event: InputEvent) => {
      const isSpace = event.inputType === "insertText" && event.data === " ";
      if (isSpace && startListAfterDash(box)) event.preventDefault();
    };
    box.addEventListener("beforeinput", onBeforeInput);
    return () => box.removeEventListener("beforeinput", onBeforeInput);
  }, [boxRef]);
}

/** The browser starts in front of the text when the keyboard or a button leads here. */
function leaveStart(box: HTMLDivElement): void {
  const selection = window.getSelection();
  const isAtStart = selection?.isCollapsed === true && selection.anchorOffset === 0;
  if (selection?.anchorNode === box || (isAtStart && box.contains(selection.anchorNode))) {
    moveCursorToEnd(box);
  }
}

function handlePaste(event: ClipboardEvent<HTMLDivElement>, takesFiles: boolean): void {
  event.preventDefault();
  if (takesFiles && !isPastedText(event.clipboardData)) return;
  const accountId = event.currentTarget.dataset["accountId"];
  insertWritten(event.currentTarget, readTransfer(event.clipboardData, accountId));
}

function handleDrop(event: DragEvent<HTMLDivElement>): void {
  event.preventDefault();
  if (event.dataTransfer.files.length > 0) return;
  const range = document.caretRangeFromPoint(event.clientX, event.clientY);
  if (range !== null)
    window
      .getSelection()
      ?.setBaseAndExtent(
        range.startContainer,
        range.startOffset,
        range.startContainer,
        range.startOffset,
      );
  const accountId = event.currentTarget.dataset["accountId"];
  insertWritten(event.currentTarget, readTransfer(event.dataTransfer, accountId));
}

/**
 * The box a message is written in, which shows bold, lists and links as they will arrive. It grows
 * with its text. `className` sets the space around the text, where a click also puts the cursor.
 */
export function ComposerTextBox(props: {
  readonly boxRef: RefObject<HTMLDivElement | null>;
  readonly written: WrittenText;
  /** The account it goes out from, whose workspace may have its own emoji. */
  readonly accountId?: string | undefined;
  readonly label: string;
  readonly placeholder: string;
  readonly isDisabled?: boolean | undefined;
  /** Whether pasted files are attached. Only the text that came with them is used otherwise. */
  readonly takesFiles: boolean;
  readonly className?: string | undefined;
  readonly onChange: (written: WrittenText) => void;
}) {
  const { boxRef, written, isDisabled = false } = props;
  useShownText(boxRef, written, props.accountId);
  useTypedLists(boxRef);
  const showsPlaceholder =
    !hasWords(written) && written.length < 2 && written.every(({ kind }) => kind === "text");
  return (
    <div className="group grid">
      {showsPlaceholder && (
        <span
          aria-hidden="true"
          className={`pointer-events-none truncate text-[15px] leading-6 text-ink-muted [grid-area:1/1] group-has-[ul,blockquote]:hidden ${props.className ?? ""}`}
        >
          {props.placeholder}
        </span>
      )}
      <div
        ref={boxRef}
        data-account-id={props.accountId}
        role="textbox"
        aria-multiline="true"
        aria-label={props.label}
        aria-disabled={isDisabled}
        tabIndex={isDisabled ? -1 : 0}
        contentEditable={!isDisabled}
        onInput={(event) => props.onChange(readWrittenDom(event.currentTarget))}
        onFocus={(event) => leaveStart(event.currentTarget)}
        onPaste={(event) => handlePaste(event, props.takesFiles)}
        onDrop={handleDrop}
        onDragStart={(event) => event.preventDefault()}
        className={`min-w-0 [grid-area:1/1] ${TEXT_STYLE} ${isDisabled ? "opacity-50" : ""} ${props.className ?? ""}`}
      />
    </div>
  );
}
