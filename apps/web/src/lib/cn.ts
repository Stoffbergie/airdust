export type ClassPart = string | false | null | undefined;

/** Joins truthy Tailwind or CSS class names in order without extra whitespace. */
export function cn(...parts: ReadonlyArray<ClassPart>): string {
  const tokens: Array<string> = [];
  for (const part of parts) {
    if (typeof part !== "string") continue;
    const trimmed = part.trim();
    if (trimmed !== "") tokens.push(trimmed);
  }
  return tokens.join(" ");
}
