const MESSAGE_MARK_RE = /-[0-9a-f]{16}$/;

/**
 * The row a message was in when the app got its id. The id shown to the app ends in a mark that
 * says which message it is, stored ids do not have that ending.
 */
export function rowIdOfShownMessage(shownId: string): string {
  return shownId.replace(MESSAGE_MARK_RE, "");
}

/** The stable 16-hex mark of a shown message, or the id itself when unhashed. */
export function messageMarkOf(shownId: string): string {
  return MESSAGE_MARK_RE.exec(shownId)?.[0]?.slice(1) ?? shownId;
}

/** Whether two ids name the same message, also when it was in another row at the time. */
export function isSameShownMessage(a: string, b: string): boolean {
  const mark = MESSAGE_MARK_RE.exec(a)?.[0];
  return a === b || (mark !== undefined && b.endsWith(mark));
}

/** Finds the message an id was given for, also when it has moved to another row since. */
export function findShownMessage<T extends { readonly id: string }>(
  messages: ReadonlyArray<T>,
  id: string,
): T | undefined {
  return (
    messages.find((message) => message.id === id) ??
    messages.find((message) => isSameShownMessage(message.id, id))
  );
}
