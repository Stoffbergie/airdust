import { useEffect, useState } from "react";

import type { OwnEmojiList, WrittenSpan } from "@airdust/contracts";

/** One emoji that can be picked. */
export interface EmojiChoice {
  /** The emoji itself, or `:name:` for one a workspace made. */
  readonly text: string;
  readonly name: string;
  /** Lowercase words it is found by, each with a space in front. */
  readonly searchText: string;
  /** Where it belongs, such as "Food and Drink" or "Tidewell’s own". */
  readonly groupName: string;
  /** The account whose workspace made it. */
  readonly ownerId?: string | undefined;
}

export interface EmojiGroup {
  readonly name: string;
  readonly icon: EmojiChoice;
  readonly choices: ReadonlyArray<EmojiChoice>;
}

const GROUP_ICONS: Readonly<Record<string, string>> = {
  "Smileys and Emotion": "😀",
  "People and Body": "👋",
  "Animals and Nature": "🐶",
  "Food and Drink": "☕",
  "Travel and Places": "✈️",
  Activities: "⚽",
  Objects: "💡",
  Symbols: "❤️",
  Flags: "🏁",
};

function toChoice(text: string, name: string, groupName: string, keywords = ""): EmojiChoice {
  const searchText = ` ${name} ${keywords}`.toLowerCase();
  return { text, name: name.charAt(0).toUpperCase() + name.slice(1), searchText, groupName };
}

function toGroup(name: string, choices: ReadonlyArray<EmojiChoice>): EmojiGroup {
  return { name, icon: toChoice(GROUP_ICONS[name] ?? "", name, name), choices };
}

/** Reads the list of standard emoji: `# group`, then `emoji|name|other words` on each line. */
function readStandardEmoji(list: string): ReadonlyArray<EmojiGroup> {
  return list
    .split(/^# /m)
    .slice(1)
    .map((part) => {
      const [groupName = "", ...lines] = part.trim().split("\n");
      const choices = lines.map((line) => {
        const [text = "", name = "", keywords] = line.split("|");
        return toChoice(text, name, groupName, keywords);
      });
      return toGroup(groupName, choices);
    });
}

let standardEmoji: ReadonlyArray<EmojiGroup> = [];

/** The standard emoji, which are only loaded once someone looks for one. */
export function useStandardEmoji(isWanted = true): ReadonlyArray<EmojiGroup> {
  const [groups, setGroups] = useState(standardEmoji);
  useEffect(() => {
    if (!isWanted) return undefined;
    let isCurrent = true;
    const load = async () => {
      if (standardEmoji.length === 0) {
        const { default: list } = await import("./emoji.txt?raw");
        standardEmoji = readStandardEmoji(list);
      }
      if (isCurrent) setGroups(standardEmoji);
    };
    void load();
    return () => {
      isCurrent = false;
    };
  }, [isWanted]);
  return groups;
}

export function toOwnGroup(
  accountId: string | undefined,
  { workspace, names }: OwnEmojiList,
): EmojiGroup | undefined {
  const groupName = `${workspace}’s own`;
  const choices = names.map((name) => ({
    text: `:${name}:`,
    name,
    searchText: ` ${name} ${name.replaceAll(/[-_]/g, " ")}`,
    groupName,
    ownerId: accountId,
  }));
  const [icon] = choices;
  return icon && { name: groupName, icon, choices };
}

export function toRecentGroup(choices: ReadonlyArray<EmojiChoice>): EmojiGroup {
  return { name: "Recent", icon: toChoice("⏰", "Recent", "Recent"), choices };
}

/** Keeps the emoji that have a word starting with each word of the question. */
export function searchEmoji(
  groups: ReadonlyArray<EmojiGroup>,
  question: string,
): ReadonlyArray<EmojiGroup> {
  const words = question
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/^:+|:+$/g, ""))
    .filter(Boolean);
  if (words.length === 0) return groups;
  const isFound = ({ searchText }: EmojiChoice) =>
    words.every((word) => searchText.includes(` ${word}`));
  return groups.map((group) => ({ ...group, choices: group.choices.filter(isFound) }));
}

export function toEmojiSpan({ text, name, ownerId }: EmojiChoice): WrittenSpan {
  return ownerId === undefined ? { text } : { text, emoji: name };
}
