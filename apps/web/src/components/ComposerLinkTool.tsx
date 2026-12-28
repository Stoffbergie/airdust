import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { Link } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type RefObject, useState } from "react";

import { COMPOSER_POPOVER } from "../lib/composerPopover.ts";
import { useDismissOnCover } from "../lib/dismissMenus.ts";
import { readLinkTarget } from "../lib/linkTarget.ts";
import { useKeptSelection } from "../lib/useKeptSelection.ts";
import { linkSelection } from "../lib/writtenEditing.ts";
import { ComposerTool } from "./ComposerTool.tsx";

const FIELD =
  "mb-1.5 flex h-[38px] items-center gap-2.5 rounded-[10px] bg-ink/5 px-3 text-[13px] text-ink-muted";
const INPUT =
  "min-w-0 flex-1 border-0 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none";

/** The words and the address of a link, starting from the words that were selected. */
function LinkForm(props: {
  readonly initialText: string;
  readonly onAdd: (text: string, href: string) => void;
}) {
  const [text, setText] = useState(props.initialText);
  const [address, setAddress] = useState("");
  const href = readLinkTarget(address);
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (href !== undefined) props.onAdd(text.trim() || address.trim(), href);
  };
  return (
    <form onSubmit={handleSubmit}>
      <label className={FIELD}>
        Text
        <input value={text} onChange={(event) => setText(event.target.value)} className={INPUT} />
      </label>
      <label className={FIELD}>
        Link
        <input
          data-link-address
          value={address}
          placeholder="Paste or type a link"
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setAddress(event.target.value)}
          className={INPUT}
        />
      </label>
      <button
        type="submit"
        disabled={href === undefined}
        className="airdust-press mt-0.5 block h-9 w-full cursor-pointer rounded-full bg-accent text-[14px] font-semibold text-accent-fg enabled:hover:bg-accent-deep disabled:cursor-default disabled:bg-ink/9 disabled:text-ink-muted"
      >
        Add link
      </button>
    </form>
  );
}

/** Adds the link instead of sending the mail that is written around it. */
function handleSendKey(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  if (!event.repeat) event.currentTarget.querySelector("form")?.requestSubmit();
}

/** Turns the selected words into a link. */
export function ComposerLinkTool(props: {
  readonly boxRef: RefObject<HTMLElement | null>;
  /** Called with true when a link is started, and with false once its window is gone. */
  readonly onWritingChange: (isWriting: boolean) => void;
}) {
  const { onWritingChange } = props;
  const [isOpen, setIsOpen] = useState(false);
  const [selectedText, setSelectedText] = useState("");
  useDismissOnCover(isOpen, () => setIsOpen(false));
  const { keep, returnToText, write } = useKeptSelection(props.boxRef);
  const handleOpenChange = (next: boolean) => {
    if (next) {
      setSelectedText(keep());
      onWritingChange(true);
    }
    setIsOpen(next);
  };
  const handleAdd = (text: string, href: string) => {
    if (text !== "" && text === selectedText.trim()) {
      returnToText();
      linkSelection(href);
    } else {
      write({ text, href });
    }
    setIsOpen(false);
  };
  return (
    <Popover
      open={isOpen}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(next) => {
        if (!next) onWritingChange(false);
      }}
    >
      <PopoverTrigger render={<ComposerTool label="Link" icon={Link} isActive={isOpen} />} />
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        aria-label="Add a link"
        onKeyDown={handleSendKey}
        initialFocus={selectedText === "" ? "auto" : "[data-link-address]"}
        finalFocus={returnToText}
        className={`w-[320px] p-3 ${COMPOSER_POPOVER}`}
      >
        <LinkForm initialText={selectedText} onAdd={handleAdd} />
      </PopoverContent>
    </Popover>
  );
}
