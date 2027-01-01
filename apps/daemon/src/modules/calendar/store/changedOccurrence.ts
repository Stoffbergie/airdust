const CHANGED_OCCURRENCE_MARK = "/RID=";

/** The calendar gives a changed occurrence its own mark at the end of the shared event id. */
export function dropOccurrenceMark(id: string): string {
  return id.split(CHANGED_OCCURRENCE_MARK)[0] ?? id;
}
