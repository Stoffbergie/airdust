import { useState } from "react";

import type { RowNotice } from "../lib/rowNotices.ts";

/**
 * Tells a screen reader once what just happened to a row. It is there before that, or it stays
 * silent. An older notice is not told again when a newer one is undone.
 */
export function RowNoticeNews({
  noticeById,
}: {
  readonly noticeById: ReadonlyMap<string, RowNotice>;
}) {
  const [told, setTold] = useState<RowNotice>();
  const untold = [...noticeById.values()].findLast(
    ({ startedAt }) => told === undefined || startedAt > told.startedAt,
  );
  if (untold !== undefined) setTold(untold);
  const isCurrent = told !== undefined && noticeById.get(told.item.id) === told;
  return (
    <span role="status" aria-live="polite" className="sr-only">
      {isCurrent && <span key={told.startedAt}>{`${told.name}: ${told.text}`}</span>}
    </span>
  );
}
