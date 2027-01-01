import {
  Code,
  FileText,
  Heading1,
  Heading2,
  Image,
  Link2,
  List,
  ListOrdered,
  type LucideIcon,
  SquareCheck,
  Table,
  TextQuote,
  Type,
} from "lucide-react";

import type { NoteBlockKind, NoteLinkTarget } from "@airdust/contracts";

/** Something to pick in a list next to the text. */
export interface NoteChoice<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: LucideIcon | NoteLinkTarget["source"];
  /** What to type at the start of a line for the same thing, or what tells it from others. */
  readonly hint?: string;
  /** Draws a line above it. */
  readonly startsGroup?: boolean;
}

interface KindChoice extends NoteChoice<NoteBlockKind> {
  readonly icon: LucideIcon;
}

/** What a line of text can be, with what to type for it. */
const LINE_CHOICES: ReadonlyArray<KindChoice> = [
  { id: "heading", label: "Heading", icon: Heading1, hint: "#" },
  { id: "subheading", label: "Subheading", icon: Heading2, hint: "##" },
  { id: "check", label: "Checklist", icon: SquareCheck, hint: "[]" },
  { id: "bullet", label: "Bullets", icon: List, hint: "-" },
  { id: "number", label: "Numbers", icon: ListOrdered, hint: "1." },
  { id: "quote", label: "Quote", icon: TextQuote, hint: ">" },
  { id: "code", label: "Code", icon: Code, hint: "```" },
];

/** What selected lines can be turned into. */
export const TURN_CHOICES: ReadonlyArray<KindChoice> = [
  { id: "text", label: "Text", icon: Type },
  ...LINE_CHOICES,
];

/** What a slash can add. */
export const ADD_CHOICES: ReadonlyArray<NoteChoice<NoteBlockKind | "item" | "page">> = [
  ...LINE_CHOICES,
  { id: "page", label: "Page inside this one", icon: FileText, startsGroup: true },
  { id: "table", label: "Table", icon: Table },
  { id: "picture", label: "Picture", icon: Image },
  { id: "item", label: "Mail, chat or event", icon: Link2 },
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
