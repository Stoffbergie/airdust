const NOTE_ADDRESS_PATTERN = /^airdust:\/\/note\/([^/?#]+)/;

/** Writes the link that opens a note in Airdust from any other app on this Mac. */
export function writeNoteAddress(noteId: string): string {
  return `airdust://note/${encodeURIComponent(noteId)}`;
}

/** Reads which note a link opens, or returns undefined for any other link. */
export function readNoteAddress(link: string): string | undefined {
  const [, id] = NOTE_ADDRESS_PATTERN.exec(link) ?? [];
  try {
    return id === undefined ? undefined : decodeURIComponent(id);
  } catch {
    return undefined;
  }
}
