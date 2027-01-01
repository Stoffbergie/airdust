import { readStoredText, storeText } from "../../ui/behaviour/storedPreference.ts";
import type { EmojiChoice } from "./emojiChoices.ts";

const STORAGE_KEY = "airdust.recentEmoji";
const MAX_REMEMBERED = 60;
const MAX_SHOWN = 16;
const COMMON = "👍 ❤️ 😂 🎉 🙏 👀 🔥 ✅ 😅 💯 🙌 👏 😊 🤔 👌 🚀".split(" ");
const LOOK_AND_SKIN_TONE = /\uFE0F|\p{Emoji_Modifier}/gu;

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

function toPlainEmoji(text: string): string {
  return text.replaceAll(LOOK_AND_SKIN_TONE, "");
}

/**
 * The emoji picked last on this Mac, out of the ones that can be used here. The places left go to
 * those the person used in messages and reactions before, and then to common ones.
 */
export function listRecentEmoji(
  choices: ReadonlyArray<EmojiChoice>,
  used: ReadonlyArray<string>,
): ReadonlyArray<EmojiChoice> {
  const byEntry = new Map(choices.map((choice) => [toEntry(choice), choice]));
  const byEmoji = new Map(choices.map((choice) => [toPlainEmoji(choice.text), choice]));
  const picked = readEntries().flatMap((entry) => byEntry.get(entry) ?? []);
  const others = [...used, ...COMMON].flatMap((text) => byEmoji.get(toPlainEmoji(text)) ?? []);
  return [...new Set([...picked, ...others])].slice(0, MAX_SHOWN);
}
