import {
  type ClipboardEvent,
  type DragEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";

import type { WrittenText } from "@airdust/contracts";
import { toPlainText } from "@airdust/shared/writing/writtenText";

import { EmojiMenuList } from "../../emoji/EmojiMenuList.tsx";
import { useTypedEmoji } from "../../emoji/typedEmoji.ts";
import { useEmojiMenu } from "../../emoji/useEmojiMenu.ts";
import { isPastedText, isPicture } from "../../files/outgoingFiles.ts";
import { PictureTools } from "../../files/PictureTools.tsx";
import {
  canUnderline,
  isSameDraftText,
  toDraftText,
  withoutPictures,
  withoutUnderline,
} from "../drafts/draftText.ts";
import { ComposerHint } from "./ComposerHint.tsx";
import { joinLineToName, leaveMention, lockMentions } from "./mentionEditing.ts";
import type { Mentions } from "./useMentions.ts";
import type { WaitingText } from "./useWaitingText.ts";
import { readTransfer, readNumber, readWrittenDom, renderWritten } from "./writtenDom.ts";
import {
  deleteSelection,
  insertWritten,
  moveCursorToEnd,
  startListAfterDash,
} from "./writtenEditing.ts";

const TEXT_STYLE =
  "text-[15px] leading-6 whitespace-pre-wrap text-ink outline-none [overflow-wrap:anywhere] focus-visible:outline-none [&_a]:cursor-text [&_a]:underline [&_a]:decoration-hairline-strong [&_a]:underline-offset-[3px] [&_blockquote]:border-l-2 [&_blockquote]:border-hairline-strong [&_blockquote]:pl-3 [&_blockquote]:text-ink-secondary [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-6 [&_img]:mx-px [&_img]:inline-block [&_img]:h-[22px] [&_img]:align-[-.3em] [&_img[data-file-id]]:mx-0 [&_img[data-file-id]]:my-1 [&_img[data-file-id]]:mr-2 [&_img[data-file-id]]:h-[132px] [&_img[data-file-id]]:max-w-full [&_img[data-file-id]]:cursor-pointer [&_img[data-file-id]]:rounded-[10px] [&_img[data-file-id]]:object-cover [&_img[data-file-id]]:align-bottom [&_[data-mention]]:rounded-[5px] [&_[data-mention]]:bg-ink/8 [&_[data-mention]]:px-[5px] [&_[data-mention]]:font-semibold";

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
    lockMentions(box);
    if (document.activeElement === box) moveCursorToEnd(box);
  }, [boxRef, written, accountId]);
}

const LINE_JOINING_KEYS: Partial<Record<string, "Backspace" | "Delete">> = {
  deleteContentBackward: "Backspace",
  deleteContentForward: "Delete",
};

/** Starts a list after a typed dash, joins lines at a name, and refuses a look that gets lost. */
function useTypedLooks(boxRef: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    const onBeforeInput = (event: InputEvent) => {
      const isSpace = event.inputType === "insertText" && event.data === " ";
      const isLost =
        event.inputType === "formatUnderline" && !canUnderline(box.dataset["accountId"]);
      const joiningKey = LINE_JOINING_KEYS[event.inputType];
      const isDone =
        (isSpace && startListAfterDash(box)) ||
        (joiningKey !== undefined && joinLineToName(box, joiningKey));
      if (isLost || isDone) event.preventDefault();
    };
    box.addEventListener("beforeinput", onBeforeInput);
    return () => box.removeEventListener("beforeinput", onBeforeInput);
  }, [boxRef]);
}

function useMentionClicks(boxRef: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    const onClick = () => leaveMention(box);
    box.addEventListener("click", onClick);
    return () => box.removeEventListener("click", onClick);
  }, [boxRef]);
}

/** The browser starts in front of the text when the keyboard or a button leads here. */
function leaveStart(box: HTMLDivElement): void {
  const selection = window.getSelection();
  const isAtStart = selection?.isCollapsed === true && selection.anchorOffset === 0;
  if (isAtStart && box.contains(selection.anchorNode)) moveCursorToEnd(box);
}

const BLOCK_TAGS = new Set(["DIV", "P", "LI", "BLOCKQUOTE"]);

function hasTrailingEmptyBlock(fragment: DocumentFragment): boolean {
  const last = fragment.lastElementChild;
  if (last === null || fragment.childNodes.length < 2) return false;
  return (
    BLOCK_TAGS.has(last.tagName) &&
    last.textContent === "" &&
    last.querySelector("img, br") === null
  );
}

function wrapWithAncestors(
  fragment: DocumentFragment,
  commonAncestor: Node,
  root: HTMLElement,
): HTMLDivElement {
  let inner: Node = fragment;
  let cursor =
    commonAncestor instanceof HTMLElement ? commonAncestor : commonAncestor.parentElement;
  while (cursor !== null && cursor !== root && root.contains(cursor)) {
    const wrapper = cursor.cloneNode(false);
    wrapper.appendChild(inner);
    inner = wrapper;
    cursor = cursor.parentElement;
  }
  const box = document.createElement("div");
  box.appendChild(inner);
  return box;
}

/** Has a copied list count from the first entry that was selected. */
function keepFirstNumber(box: HTMLElement, { startContainer }: Range): void {
  const start =
    startContainer instanceof HTMLElement ? startContainer : startContainer.parentElement;
  const entry = start?.closest<HTMLElement>("ol > li") ?? null;
  const list = box.querySelector("ol");
  if (entry !== null && list !== null) list.start = readNumber(entry);
}

function copySelectionWithEmoji(event: ClipboardEvent<HTMLDivElement>, isCut: boolean): boolean {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  if (!event.currentTarget.contains(range.commonAncestorContainer)) return false;
  const fragment = range.cloneContents();
  if (fragment.querySelector("img[data-emoji], img[data-file-id]") === null) return false;
  const trailingBreak = hasTrailingEmptyBlock(fragment);
  const box = wrapWithAncestors(fragment, range.commonAncestorContainer, event.currentTarget);
  keepFirstNumber(box, range);
  const plain = toPlainText(readWrittenDom(box));
  event.preventDefault();
  event.clipboardData.setData(
    "text/plain",
    trailingBreak && !plain.endsWith("\n") ? `${plain}\n` : plain,
  );
  event.clipboardData.setData("text/html", box.innerHTML);
  if (isCut) deleteSelection();
  return isCut;
}

interface FileSupport {
  /** Whether pasted files are attached. Only the text that came with them is used otherwise. */
  readonly takesFiles: boolean;
  /** Whether pictures that were copied from a message stand in the text and go out with it. */
  readonly placesPictures?: boolean | undefined;
}

function insertTransfer(
  box: HTMLDivElement,
  transfer: DataTransfer,
  placesPictures: boolean,
): void {
  const accountId = box.dataset["accountId"];
  const pasted = readTransfer(transfer, accountId);
  const written = placesPictures ? pasted : withoutPictures(pasted);
  insertWritten(box, canUnderline(accountId) ? written : withoutUnderline(written));
}

function handlePaste(
  event: ClipboardEvent<HTMLDivElement>,
  { takesFiles, placesPictures = false }: FileSupport,
): void {
  event.preventDefault();
  if (takesFiles && !isPastedText(event.clipboardData)) return;
  insertTransfer(event.currentTarget, event.clipboardData, placesPictures);
}

function handleDrop(event: DragEvent<HTMLDivElement>, placesPictures = false): void {
  event.preventDefault();
  const hasFiles = event.dataTransfer.files.length > 0;
  const hasPictures = placesPictures && [...event.dataTransfer.files].some(isPicture);
  if (hasFiles && !hasPictures) return;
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
  if (hasFiles) return;
  insertTransfer(event.currentTarget, event.dataTransfer, placesPictures);
}

/**
 * The box a message is written in, which shows bold, lists and links as they will arrive. It grows
 * with its text. `className` sets the space around the text, where a click also puts the cursor.
 */
export function ComposerTextBox(
  props: FileSupport & {
    readonly boxRef: RefObject<HTMLDivElement | null>;
    readonly written: WrittenText;
    /** The account it goes out from, whose workspace may have its own emoji. */
    readonly accountId?: string | undefined;
    /** The list of people that opens while a name is typed. */
    readonly mentions?: Mentions | undefined;
    readonly label: string;
    readonly placeholder: string;
    readonly waiting?: WaitingText | undefined;
    readonly isDisabled?: boolean | undefined;
    readonly className?: string | undefined;
    readonly onChange: (written: WrittenText) => void;
  },
) {
  const { boxRef, written, mentions, isDisabled = false } = props;
  const cutFiredInputRef = useRef(false);
  useShownText(boxRef, written, props.accountId);
  useTypedLooks(boxRef);
  useTypedEmoji(boxRef);
  useMentionClicks(boxRef);
  const emojiMenu = useEmojiMenu(boxRef, props.accountId);
  const hasPeople = mentions !== undefined && mentions.isOpen && mentions.people.length > 0;
  const list = hasPeople ? mentions : emojiMenu;
  const isListOpen = hasPeople || emojiMenu.isOpen;
  return (
    <div className="group relative grid">
      <ComposerHint
        written={written}
        placeholder={props.placeholder}
        waiting={props.waiting}
        className={props.className ?? ""}
      />
      <div
        ref={boxRef}
        data-account-id={props.accountId}
        role="textbox"
        aria-multiline="true"
        aria-autocomplete="list"
        aria-controls={isListOpen ? list.listId : undefined}
        aria-activedescendant={
          isListOpen ? `${list.listId}-${String(list.activeIndex)}` : undefined
        }
        aria-label={props.label}
        aria-describedby={props.waiting?.describedBy}
        aria-disabled={isDisabled}
        tabIndex={isDisabled ? -1 : 0}
        contentEditable={!isDisabled}
        onInput={(event) => {
          cutFiredInputRef.current = true;
          lockMentions(event.currentTarget);
          leaveMention(event.currentTarget);
          props.onChange(readWrittenDom(event.currentTarget));
        }}
        onFocus={(event) => leaveStart(event.currentTarget)}
        onCopy={(event) => void copySelectionWithEmoji(event, false)}
        onCut={(event) => {
          if (isDisabled) return;
          cutFiredInputRef.current = false;
          if (copySelectionWithEmoji(event, true) && !cutFiredInputRef.current) {
            props.onChange(readWrittenDom(event.currentTarget));
          }
        }}
        onPaste={(event) => handlePaste(event, props)}
        onDrop={(event) => handleDrop(event, props.placesPictures)}
        onDragStart={(event) => event.preventDefault()}
        className={`min-w-0 [grid-area:1/1] ${TEXT_STYLE} ${isDisabled ? "opacity-50" : ""} ${props.className ?? ""}`}
      />
      <PictureTools boxRef={boxRef} />
      <EmojiMenuList menu={emojiMenu} />
    </div>
  );
}
