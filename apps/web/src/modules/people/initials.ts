/** The letters in the circle of someone without a picture, from their name or address. */
export function initialsOf(name: string): string {
  const words = name
    .trim()
    .split(/[\s@._-]+/)
    .filter((word) => word.length > 0);
  if (words.length >= 2) return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || "?";
}
