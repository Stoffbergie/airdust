import type { RowNotice } from "../lib/rowNotices.ts";

/** Tells a screen reader what just happened to a row. It is there before that, or it stays silent. */
export function RowNoticeNews(props: { readonly noticeById: ReadonlyMap<string, RowNotice> }) {
  const newest = [...props.noticeById.values()].at(-1);
  return (
    <span role="status" aria-live="polite" className="sr-only">
      {newest !== undefined && `${newest.name}: ${newest.text}`}
    </span>
  );
}
