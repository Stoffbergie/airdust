import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { Link } from "lucide-react";
import { type KeyboardEvent, type RefObject, useState } from "react";

import { COMPOSER_POPOVER } from "../lib/composerPopover.ts";
import { useDismissOnCover } from "../lib/dismissMenus.ts";
import { changeLink, linkAtCursor, readLinkText, removeLink } from "../lib/linkEditing.ts";
import { useKeptSelection } from "../lib/useKeptSelection.ts";
import {
  type OpenLink,
  toOpenLink,
  useEscapeFirst,
  useLeavingLink,
  useLinkClicks,
} from "../lib/useOpenLink.ts";
import { linkSelection } from "../lib/writtenEditing.ts";
import { ComposerLinkForm } from "./ComposerLinkForm.tsx";
import { ComposerTool } from "./ComposerTool.tsx";

/** Saves the link instead of sending the mail that is written around it. */
function handleSendKey(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  if (!event.repeat) event.currentTarget.querySelector("form")?.requestSubmit();
}

interface LinkPanel {
  /** Counts the times it opened, so that it starts anew also while the last one still closes. */
  readonly opening: number;
  readonly text: string;
  /** Missing while a new link is added. */
  readonly link: OpenLink | undefined;
  /** Whether the keyboard stays in the text, as after a click on a link there. */
  readonly staysInText: boolean;
}

const NEW_LINK: LinkPanel = { opening: 0, text: "", link: undefined, staysInText: false };

function resolveInitialFocus({ text, link, staysInText }: LinkPanel): string {
  if (staysInText) return "none";
  return text === "" && link === undefined ? "auto" : "[data-link-address]";
}

function readLinkAtCursor(box: HTMLElement | null): OpenLink | undefined {
  const element = linkAtCursor(box);
  if (element === undefined) return undefined;
  const cursor = window.getSelection()?.getRangeAt(0).getBoundingClientRect();
  return toOpenLink(element, cursor?.bottom ?? 0);
}

/** Adds a link where the cursor is or to the selected words, and changes one that is clicked. */
export function ComposerLinkTool(props: { readonly boxRef: RefObject<HTMLElement | null> }) {
  const { boxRef } = props;
  const [isOpen, setIsOpen] = useState(false);
  const [panel, setPanel] = useState(NEW_LINK);
  const { link } = panel;
  const close = () => setIsOpen(false);
  useDismissOnCover(isOpen, close);
  useEscapeFirst(isOpen, close);
  const { keep, returnToText, write } = useKeptSelection(boxRef);
  const open = (clicked: OpenLink | undefined, staysInText: boolean) => {
    const selectedText = keep();
    const text = clicked ? readLinkText(boxRef.current, clicked.element) : selectedText;
    setPanel({
      opening: panel.opening + 1,
      text,
      link: clicked,
      staysInText,
    });
    setIsOpen(true);
  };
  const isInText = () => document.activeElement === boxRef.current;
  useLinkClicks(boxRef, (clicked) => open(clicked, true));
  useLeavingLink(boxRef, isOpen ? link?.element : undefined, close);
  const handleSave = (text: string, href: string) => {
    const box = boxRef.current;
    if (box !== null && link !== undefined) {
      changeLink(box, link.element, { text, href });
    } else if (text !== "" && text === panel.text) {
      returnToText();
      linkSelection(href);
    } else {
      write({ text, href });
    }
    close();
  };
  const handleRemove = () => {
    if (boxRef.current !== null && link !== undefined) removeLink(boxRef.current, link.element);
    close();
  };
  return (
    <Popover
      open={isOpen}
      onOpenChange={(next) => (next ? open(readLinkAtCursor(boxRef.current), false) : close())}
    >
      <PopoverTrigger render={<ComposerTool label="Link" icon={Link} isActive={isOpen} />} />
      <PopoverContent
        {...(link !== undefined && { anchor: { getBoundingClientRect: link.readPlace } })}
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        aria-label={link === undefined ? "Add a link" : "Edit link"}
        onKeyDown={handleSendKey}
        initialFocus={resolveInitialFocus(panel)}
        finalFocus={() => (isInText() ? boxRef.current : returnToText())}
        className={`w-[320px] p-3 ${COMPOSER_POPOVER}`}
      >
        <ComposerLinkForm
          key={panel.opening}
          initialText={panel.text}
          initialAddress={link?.element.getAttribute("href") ?? ""}
          onSave={handleSave}
          onRemove={link && handleRemove}
        />
      </PopoverContent>
    </Popover>
  );
}
