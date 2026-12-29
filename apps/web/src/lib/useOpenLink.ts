import { type RefObject, useEffect, useEffectEvent } from "react";

import { isSelectionInLink, linkAtCursor } from "./linkEditing.ts";

/** A link of the text that is being looked at, with where it stands. */
export interface OpenLink {
  readonly element: HTMLAnchorElement;
  readonly readPlace: () => DOMRect;
}

/** Keeps the last place of the line of a link at a height, for the panel to close where it was. */
export function toOpenLink(element: HTMLAnchorElement, height: number): OpenLink {
  const lines = [...element.getClientRects()];
  const line = Math.max(
    0,
    lines.findIndex(({ top, bottom }) => height >= top && height <= bottom),
  );
  let place = lines[line] ?? new DOMRect();
  return {
    element,
    readPlace: () => {
      place = element.getClientRects()[line] ?? place;
      return place;
    },
  };
}

function isInBox(box: HTMLElement | null, { target }: Event): box is HTMLElement {
  return target instanceof Node && box?.contains(target) === true;
}

/**
 * Tells when a link in a text box is clicked. Selecting some of its words is not a click. The box
 * is another one after each message, so this listens around it.
 */
export function useLinkClicks(
  boxRef: RefObject<HTMLElement | null>,
  onClickLink: (link: OpenLink) => void,
): void {
  const onClick = useEffectEvent((event: MouseEvent) => {
    const box = boxRef.current;
    if (!isInBox(box, event) || !box.isContentEditable) return;
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    const isSelecting = window.getSelection()?.isCollapsed === false;
    if (link === null || isSelecting) return;
    if (linkAtCursor(box) !== link) window.getSelection()?.collapse(link, 0);
    onClickLink(toOpenLink(link, event.clientY));
  });
  useEffect(() => {
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
}

/** Closes the panel beside a link when the text is typed in or the cursor leaves the link. */
export function useLeavingLink(
  boxRef: RefObject<HTMLElement | null>,
  link: HTMLAnchorElement | undefined,
  onLeave: () => void,
): void {
  const onType = useEffectEvent((event: Event) => {
    if (isInBox(boxRef.current, event)) onLeave();
  });
  const onMove = useEffectEvent(() => {
    const box = boxRef.current;
    if (box === null || link === undefined || document.activeElement !== box) return;
    if (!isSelectionInLink(box, link)) onLeave();
  });
  useEffect(() => {
    if (link === undefined) return undefined;
    document.addEventListener("input", onType);
    document.addEventListener("selectionchange", onMove);
    return () => {
      document.removeEventListener("input", onType);
      document.removeEventListener("selectionchange", onMove);
    };
  }, [link]);
}

/** Keeps a held Escape from also closing what is under the panel it closed. */
function ignoreHeldEscape(): void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !event.repeat) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const release = () => {
    document.removeEventListener("keydown", onKeyDown, { capture: true });
    document.removeEventListener("keyup", release, { capture: true });
  };
  document.addEventListener("keydown", onKeyDown, { capture: true });
  document.addEventListener("keyup", release, { capture: true });
}

/** Lets Escape close only the open panel, and not also the message being changed around it. */
export function useEscapeFirst(isOpen: boolean, onClose: () => void): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    ignoreHeldEscape();
    onClose();
  });
  useEffect(() => {
    if (!isOpen) return undefined;
    document.addEventListener("keydown", onKeyDown, { capture: true });
    return () => document.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [isOpen]);
}
