import type { SearchAnswerView } from "@airdust/contracts";

import type { JumpPlace, NewChatPersonRef } from "../../workspace/workspaceTypes.ts";

export type SearchCommandIcon = JumpPlace | "settings" | "compose";

/** Something the search field starts, instead of something it finds. */
export interface SearchCommand {
  readonly id: string;
  readonly label: string;
  readonly icon: SearchCommandIcon;
  /** For a command that changes another app: Enter only runs it once its name is being typed. */
  readonly needsName?: boolean;
  readonly run: () => void;
}

/** What the commands need of the app. A command for something that cannot be done is left out. */
export interface SearchCommandActions {
  readonly startMessage: (() => void) | undefined;
  readonly startEmail: ((to: string) => void) | undefined;
  readonly startChat: ((person: NewChatPersonRef) => void) | undefined;
  readonly startEvent: (() => void) | undefined;
  readonly openChat: (chatId: string) => void;
  readonly openSection: (section: JumpPlace) => void;
  readonly openSettings: () => void;
  /** Shows Apple Mail, or brings it to the front, which also calls off a hide that still waits. */
  readonly showAppleMail: (() => void) | undefined;
  readonly hideAppleMail: (() => void) | undefined;
  readonly restartAppleMail: (() => void) | undefined;
}

/** Commands matched directly by label vs secondary keywords. */
export interface MatchedCommands {
  readonly direct: Array<SearchCommand>;
  readonly related: Array<SearchCommand>;
}

const OTHER_WORDS: Readonly<Record<string, string>> = {
  "new-message": "new write compose email mail chat",
  "open-calendar": "week",
  settings: "preferences theme dark accounts",
};

const SECTIONS: ReadonlyArray<JumpPlace> = ["calendar", "inbox", "notes", "reminders", "agents"];

/** The commands that start something new. */
export function listNewCommands(actions: SearchCommandActions): Array<SearchCommand> {
  const { startMessage, startEvent } = actions;
  const commands: Array<SearchCommand> = [];
  if (startMessage !== undefined) {
    commands.push({
      id: "new-message",
      label: "New message",
      icon: "compose",
      run: startMessage,
    });
  }
  if (startEvent !== undefined) {
    commands.push({ id: "new-event", label: "New event", icon: "calendar", run: startEvent });
  }
  return commands;
}

function openSettingsCommand(actions: SearchCommandActions): SearchCommand {
  return { id: "settings", label: "Settings", icon: "settings", run: actions.openSettings };
}

function listAppleMailCommands(actions: SearchCommandActions): Array<SearchCommand> {
  const { showAppleMail, hideAppleMail, restartAppleMail } = actions;
  const commands = [
    { id: "hide-apple-mail", label: "Hide Apple Mail", run: hideAppleMail },
    { id: "show-apple-mail", label: "Show Apple Mail", run: showAppleMail },
    { id: "restart-apple-mail", label: "Restart Apple Mail", run: restartAppleMail },
  ];
  return commands.flatMap(({ id, label, run }) =>
    run === undefined ? [] : [{ id, label, run, icon: "inbox", needsName: true }],
  );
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

function listOtherWords(command: SearchCommand): ReadonlyArray<string> {
  return (OTHER_WORDS[command.id] ?? "").toLowerCase().split(" ").filter(Boolean);
}

function matchesDirectLabel(command: SearchCommand, typedWords: ReadonlyArray<string>): boolean {
  const [firstTyped = ""] = typedWords;
  const labelWords = command.label.toLowerCase().split(" ");
  if (command.id.startsWith("new-")) {
    const [, secondTyped = ""] = typedWords;
    const isOtherName =
      typedWords.length === 2 &&
      listOtherWords(command).some((word) => word !== "new" && word.startsWith(secondTyped));
    return (
      typedWords.length >= 2 &&
      "new".startsWith(firstTyped) &&
      (isOtherName || matchesDistinctWords(typedWords, labelWords))
    );
  }
  if (command.id.startsWith("open-") && typedWords.length === 1 && "open".startsWith(firstTyped)) {
    return false;
  }
  return matchesDistinctWords(typedWords, labelWords);
}

/** Whether "hide apple" of "Hide Apple Mail" is there, or more of it. */
function namesInFull(command: SearchCommand, typedWords: ReadonlyArray<string>): boolean {
  const label = command.label.toLowerCase();
  const [verb = "", app = ""] = label.split(" ");
  const typed = typedWords.join(" ");
  return typed.startsWith(`${verb} ${app}`) && label.startsWith(typed);
}

function matchesKeyword(command: SearchCommand, typedWords: ReadonlyArray<string>): boolean {
  const aliases = listOtherWords(command);
  return aliases.length > 0 && matchesDistinctWords(typedWords, aliases);
}

/** Splits matching commands into direct label matches and secondary keyword matches. */
export function findCommands(text: string, actions: SearchCommandActions): MatchedCommands {
  const typed = text.trim().toLowerCase();
  if (typed.length < 2) return { direct: [], related: [] };
  const sections = SECTIONS.map((section): SearchCommand => ({
    id: `open-${section}`,
    label: `Open ${section}`,
    icon: section,
    run: () => actions.openSection(section),
  }));
  const commands = [
    ...sections,
    openSettingsCommand(actions),
    ...listNewCommands(actions),
    ...listAppleMailCommands(actions),
  ];
  const typedWords = typed.split(/\s+/);
  const direct: Array<SearchCommand> = [];
  const related: Array<SearchCommand> = [];
  for (const command of commands) {
    const isNamed = command.needsName !== true || namesInFull(command, typedWords);
    const matchesLabel = matchesDirectLabel(command, typedWords);
    if (matchesLabel && isNamed) direct.push(command);
    else if (matchesLabel) related.push(command);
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
