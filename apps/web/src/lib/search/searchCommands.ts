import type { SearchAnswerView } from "@airdust/contracts";

import type { NavSection } from "../workspaceTypes.ts";

export type SearchCommandIcon = NavSection | "settings" | "compose";

/** Something the search field starts, instead of something it finds. */
export interface SearchCommand {
  readonly id: string;
  readonly label: string;
  readonly icon: SearchCommandIcon;
  readonly run: () => void;
}

/** What the commands need of the app. A command for something that cannot be done is left out. */
export interface SearchCommandActions {
  readonly startEmail: ((to?: string) => void) | undefined;
  readonly startChat: (() => void) | undefined;
  readonly startEvent: (() => void) | undefined;
  readonly openChat: (chatId: string) => void;
  readonly openSection: (section: NavSection) => void;
  readonly openSettings: () => void;
}

/** Commands matched directly by label vs secondary keywords. */
export interface MatchedCommands {
  readonly direct: Array<SearchCommand>;
  readonly related: Array<SearchCommand>;
}

const OTHER_WORDS: Readonly<Record<string, string>> = {
  "new-email": "write compose",
  "open-calendar": "week",
  settings: "preferences theme dark accounts",
};

const SECTIONS: ReadonlyArray<NavSection> = [
  "calendar",
  "inbox",
  "chats",
  "notes",
  "reminders",
  "agents",
];

/** The commands that start something new. */
export function listNewCommands(actions: SearchCommandActions): Array<SearchCommand> {
  const { startEmail, startChat, startEvent } = actions;
  const commands: Array<SearchCommand> = [];
  if (startEmail !== undefined) {
    commands.push({
      id: "new-email",
      label: "New email",
      icon: "compose",
      run: () => startEmail(),
    });
  }
  if (startChat !== undefined) {
    commands.push({ id: "new-chat", label: "New chat", icon: "chats", run: startChat });
  }
  if (startEvent !== undefined) {
    commands.push({ id: "new-event", label: "New event", icon: "calendar", run: startEvent });
  }
  return commands;
}

function openSettingsCommand(actions: SearchCommandActions): SearchCommand {
  return { id: "settings", label: "Settings", icon: "settings", run: actions.openSettings };
}

/** The commands offered before anything is typed. */
export function listFirstCommands(actions: SearchCommandActions): Array<SearchCommand> {
  return [...listNewCommands(actions), openSettingsCommand(actions)];
}

/**
 * Formats a display name and address safely for recipient parsing, quoting names with special
 * chars.
 */
export function formatRecipient(name: string, email: string): string {
  const trimmed = name.replaceAll(/[\r\n]+/g, " ").trim();
  if (trimmed === "") return email;
  if (/[",;<>()@\\]/.test(trimmed)) {
    const escaped = trimmed.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
    return `"${escaped}" <${email}>`;
  }
  return `${trimmed} <${email}>`;
}

function matchesDistinctWords(
  typedWords: ReadonlyArray<string>,
  targetWords: ReadonlyArray<string>,
): boolean {
  const used = new Set<number>();
  for (const typed of typedWords) {
    const matchIndex = targetWords.findIndex(
      (word, index) => !used.has(index) && word.startsWith(typed),
    );
    if (matchIndex === -1) return false;
    used.add(matchIndex);
  }
  return true;
}

function matchesDirectLabel(command: SearchCommand, typedWords: ReadonlyArray<string>): boolean {
  const [firstTyped = ""] = typedWords;
  const labelWords = command.label.toLowerCase().split(" ");
  if (command.id.startsWith("new-")) {
    return (
      typedWords.length >= 2 &&
      "new".startsWith(firstTyped) &&
      matchesDistinctWords(typedWords, labelWords)
    );
  }
  if (command.id.startsWith("open-") && typedWords.length === 1 && "open".startsWith(firstTyped)) {
    return false;
  }
  return matchesDistinctWords(typedWords, labelWords);
}

function matchesKeyword(command: SearchCommand, typedWords: ReadonlyArray<string>): boolean {
  const aliases = (OTHER_WORDS[command.id] ?? "").toLowerCase().split(" ").filter(Boolean);
  return aliases.length > 0 && matchesDistinctWords(typedWords, aliases);
}

/** Splits matching commands into direct label matches and secondary keyword matches. */
export function findCommands(text: string, actions: SearchCommandActions): MatchedCommands {
  const typed = text.trim().toLowerCase();
  if (typed.length < 2) return { direct: [], related: [] };
  const sections = SECTIONS.map((section) => ({
    id: `open-${section}`,
    label: `Open ${section}`,
    icon: section,
    run: () => actions.openSection(section),
  }));
  const commands = [...sections, openSettingsCommand(actions), ...listNewCommands(actions)];
  const typedWords = typed.split(/\s+/);
  const direct: Array<SearchCommand> = [];
  const related: Array<SearchCommand> = [];
  for (const command of commands) {
    if (matchesDirectLabel(command, typedWords)) direct.push(command);
    else if (matchesKeyword(command, typedWords)) related.push(command);
  }
  return { direct, related };
}

/** What can be done with the person that was named. */
export function listPersonCommands(
  person: NonNullable<SearchAnswerView["person"]>,
  actions: SearchCommandActions,
): Array<SearchCommand> {
  const { name, email, chatId } = person;
  const { startEmail } = actions;
  const [firstName = name] = name.split(" ");
  const commands: Array<SearchCommand> = [];
  if (email !== undefined && startEmail !== undefined) {
    commands.push({
      id: "email-person",
      label: `Email ${firstName}`,
      icon: "compose",
      run: () => startEmail(formatRecipient(name, email)),
    });
  }
  if (chatId !== undefined) {
    commands.push({
      id: "chat-with-person",
      label: `Chat with ${firstName}`,
      icon: "chats",
      run: () => actions.openChat(chatId),
    });
  }
  return commands;
}
