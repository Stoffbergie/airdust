import type { NoteBlockKind } from "@airdust/contracts";

import { isItemSpan } from "../insert/noteItemLinks.ts";
import { isCollapsed, isTextLine, type NoteState, readSelectedLines } from "../noteState.ts";
import {
  changeSelectedSpans,
  findSelectedReminderLine,
  readSelectedWords,
} from "./noteFormatting.ts";
import { readOpenableAddress } from "./noteSpans.ts";
import { countCharacters, readCharacters, type SpanFormat } from "./spanEdits.ts";

const FORMATS: ReadonlyArray<SpanFormat> = ["bold", "italic", "underline", "strike", "highlight"];
const HOST_PORT_PATTERN = /^[a-z0-9.-]+:\d+(?:[/?#]|$)/i;
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
const ADDRESS_PATTERN = /^[^\s/@]+@[^\s/@]+$/;

/** How the selected words look now. */
export interface SelectedLook {
  readonly kind: NoteBlockKind;
  readonly formats: ReadonlySet<SpanFormat>;
  /** The link on the first selected word that is not the name of a mail, chat or event. */
  readonly href: string | undefined;
  readonly canFormat: boolean;
  /** Whether there is a reminder for them. */
  readonly hasReminder: boolean;
}

/** Describes the selected words, or returns undefined when there are none that can be changed. */
export function describeLook(state: NoteState): SelectedLook | undefined {
  const lines = readSelectedLines(state)?.blocks;
  if (lines === undefined || isCollapsed(state.selection)) return undefined;
  const words = readSelectedWords(state);
  if (readCharacters(words).trim() === "") return undefined;
  const canFormat = !lines.every((line) => line.kind === "code");
  const kind = lines.find(isTextLine)?.kind ?? lines[0]!.kind;
  const formats = canFormat
    ? FORMATS.filter((format) => words.every((span) => span[format] === true))
    : [];
  return {
    kind,
    formats: new Set(formats),
    href: canFormat ? words.find((span) => !isItemSpan(span))?.href : undefined,
    canFormat,
    hasReminder: canFormat && findSelectedReminderLine(state) !== undefined,
  };
}

function isValidUrl(address: string): boolean {
  try {
    const parsed = new URL(address);
    if (parsed.protocol === "mailto:") return parsed.pathname.trim() !== "";
    return parsed.hostname !== "";
  } catch {
    return false;
  }
}

/** Completes an address the way a browser does, rejecting schemes or text that cannot be opened. */
export function completeLink(address: string): string | undefined {
  if (/\s/.test(address)) return undefined;
  if (HOST_PORT_PATTERN.test(address)) {
    const candidate = `https://${address}`;
    return isValidUrl(candidate) ? candidate : undefined;
  }
  if (SCHEME_PATTERN.test(address)) {
    const openable = readOpenableAddress(address);
    return openable !== undefined && isValidUrl(openable) ? openable : undefined;
  }
  const candidate = ADDRESS_PATTERN.test(address) ? `mailto:${address}` : `https://${address}`;
  return isValidUrl(candidate) ? candidate : undefined;
}

/**
 * Puts a link on the selected words. An empty address takes the link away. A mail, chat or event
 * between them keeps its own.
 */
export function linkSelected(state: NoteState, address: string): NoteState {
  const href = address.trim();
  if (countCharacters(readSelectedWords(state)) === 0) return state;
  if (href === "") {
    return changeSelectedSpans(state, (linked) => {
      if (isItemSpan(linked)) return linked;
      const { href: _href, ...span } = linked;
      return span;
    });
  }
  const completed = completeLink(href);
  if (completed === undefined) return state;
  return changeSelectedSpans(state, (linked) =>
    isItemSpan(linked) ? linked : { ...linked, href: completed },
  );
}
