import type { EmojiChoice } from "./emojiChoices.ts";
import { readStoredText, storeText } from "./storedPreference.ts";

const STORAGE_KEY = "airdust.recentEmoji";
const MAX_REMEMBERED = 60;
const MAX_SHOWN = 16;

/** Workspaces can have an emoji of the same name, so each one is kept with its account. */
function toEntry({ text, ownerId = "" }: EmojiChoice): string {
  return `${text}\t${ownerId}`;
}

function readEntries(): ReadonlyArray<string> {
  return readStoredText(STORAGE_KEY)?.split("\n") ?? [];
}

export function rememberEmoji(choice: EmojiChoice): void {
  const entry = toEntry(choice);
  const entries = [entry, ...readEntries().filter((other) => other !== entry)];
  storeText(STORAGE_KEY, entries.slice(0, MAX_REMEMBERED).join("\n"));
}

/** The emoji picked last on this Mac, out of the ones that can be used here. */
export function listRecentEmoji(choices: ReadonlyArray<EmojiChoice>): ReadonlyArray<EmojiChoice> {
  const byEntry = new Map(choices.map((choice) => [toEntry(choice), choice]));
  return readEntries()
    .flatMap((entry) => byEntry.get(entry) ?? [])
    .slice(0, MAX_SHOWN);
}
