/**
 * The row a message was in when the app got its id. The id shown to the app ends in a mark that
 * says which message it is, stored ids do not have that ending.
 */
export function rowIdOfShownMessage(shownId: string): string {
  return shownId.replace(/-[0-9a-f]{16}$/, "");
}
