import type { NoteBlockKind, NoteLinkTarget } from "@airdust/contracts";

import type { IconName } from "../../components/ui/icon.tsx";

/** Something to pick in a list next to the text. */
export interface NoteChoice<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: IconName | { readonly app: NoteLinkTarget["source"] };
  /** What to type at the start of a line for the same thing, or what tells it from others. */
  readonly hint?: string;
  /** Draws a line above it. */
  readonly startsGroup?: boolean;
}

interface KindChoice extends NoteChoice<NoteBlockKind> {
  readonly icon: IconName;
}

/** What a line of text can be, with what to type for it. */
const LINE_CHOICES: ReadonlyArray<KindChoice> = [
  { id: "heading", label: "Heading", icon: "heading-1", hint: "#" },
  { id: "subheading", label: "Subheading", icon: "heading-2", hint: "##" },
  { id: "check", label: "Checklist", icon: "reminders", hint: "[]" },
  { id: "bullet", label: "Bullets", icon: "list", hint: "-" },
  { id: "number", label: "Numbers", icon: "list-numbers", hint: "1." },
  { id: "quote", label: "Quote", icon: "quote", hint: ">" },
  { id: "code", label: "Code", icon: "code", hint: "```" },
];

/** What selected lines can be turned into. */
export const TURN_CHOICES: ReadonlyArray<KindChoice> = [
  { id: "text", label: "Text", icon: "text" },
  ...LINE_CHOICES,
];

/** What a slash can add. */
export const ADD_CHOICES: ReadonlyArray<NoteChoice<NoteBlockKind | "item" | "page">> = [
  ...LINE_CHOICES,
  { id: "page", label: "Page inside this one", icon: "note", startsGroup: true },
  { id: "table", label: "Table", icon: "table" },
  { id: "picture", label: "Picture", icon: "image" },
  { id: "item", label: "Mail, chat or event", icon: "link" },
];

/** Finds the choices with a word that starts with what was typed. */
export function filterChoices<Id extends string>(
  choices: ReadonlyArray<NoteChoice<Id>>,
  words: string,
): ReadonlyArray<NoteChoice<Id>> {
  const typed = words.trim().toLowerCase();
  return choices.filter(({ label }) => {
    const name = label.toLowerCase();
    return name.startsWith(typed) || name.split(/[\s,]+/).some((word) => word.startsWith(typed));
  });
}
