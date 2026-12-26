import {
  Code,
  Heading1,
  Heading2,
  Image,
  List,
  ListOrdered,
  type LucideIcon,
  SquareCheck,
  Table,
  TextQuote,
  Type,
} from "lucide-react";

import type { NoteBlockKind } from "@airdust/contracts";

/** Something to pick in a list next to the text. */
export interface NoteChoice<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: LucideIcon;
  /** What to type at the start of a line for the same thing. */
  readonly keys?: string;
  /** Draws a line above it. */
  readonly startsGroup?: boolean;
}

/** What a line of text can be, with what to type for it. */
const LINE_CHOICES: ReadonlyArray<NoteChoice<NoteBlockKind>> = [
  { id: "heading", label: "Heading", icon: Heading1, keys: "#" },
  { id: "subheading", label: "Subheading", icon: Heading2, keys: "##" },
  { id: "check", label: "Checklist", icon: SquareCheck, keys: "[]" },
  { id: "bullet", label: "Bullets", icon: List, keys: "-" },
  { id: "number", label: "Numbers", icon: ListOrdered, keys: "1." },
  { id: "quote", label: "Quote", icon: TextQuote, keys: ">" },
  { id: "code", label: "Code", icon: Code, keys: "```" },
];

/** What selected lines can be turned into. */
export const TURN_CHOICES: ReadonlyArray<NoteChoice<NoteBlockKind>> = [
  { id: "text", label: "Text", icon: Type },
  ...LINE_CHOICES,
];

/** What a slash can add. */
export const ADD_CHOICES: ReadonlyArray<NoteChoice<NoteBlockKind>> = [
  ...LINE_CHOICES,
  { id: "table", label: "Table", icon: Table, startsGroup: true },
  { id: "picture", label: "Picture", icon: Image },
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
