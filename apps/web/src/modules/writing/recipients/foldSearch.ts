/** Normalizes text to search it without regard to capitals and accents. */
export function foldSearch(text: string): string {
  return text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();
}
