import type { WrittenSpan, WrittenText } from "@airdust/contracts";

/** Marks each own emoji of a workspace, given as `:name:`, which a text only has as those words. */
export function nameOwnEmoji(written: WrittenText, ownEmoji: ReadonlyArray<string>): WrittenText {
  if (ownEmoji.length === 0) return written;
  const names = new RegExp(`(${ownEmoji.map((name) => name.replaceAll("+", "\\+")).join("|")})`);
  const nameIn = (span: WrittenSpan): ReadonlyArray<WrittenSpan> => {
    const isMoreThanText = [span.href, span.mentionId, span.fileId].some((id) => id !== undefined);
    if (isMoreThanText) return [span];
    const parts = span.text.split(names).filter((text) => text.length > 0);
    return parts.map((text) =>
      ownEmoji.includes(text) ? { ...span, text, emoji: text.slice(1, -1) } : { ...span, text },
    );
  };
  return written.map((line) => ({ ...line, spans: line.spans.flatMap(nameIn) }));
}
