import type { RowNotice } from "../../../window/rowNotices.ts";
import { RowNoticeUndo } from "../../../window/RowNoticeUndo.tsx";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import type { InboxLines } from "../../settings/look.ts";
import { InboxRowPicture } from "./InboxRowPicture.tsx";

/** What just happened to a row that left the list, in the place where it was, with its Undo. */
export function InboxNoticeRow(props: {
  readonly item: InboxItem;
  readonly notice: RowNotice;
  readonly lines: InboxLines;
}) {
  const { item, notice, lines } = props;
  const { name, text } = notice;
  const undo = <RowNoticeUndo notice={notice} className={lines === "one" ? "h-[24px]" : ""} />;
  if (lines === "one") {
    return (
      <div className="flex h-[30px] w-full items-center gap-2 px-2 text-[13px] leading-[18px]">
        <span className="flex w-7 shrink-0 [zoom:0.72] justify-center opacity-50">
          <InboxRowPicture item={item} />
        </span>
        <span className="max-w-[136px] min-w-10 shrink-[9999] truncate text-ink-secondary">
          {name}
        </span>
        <span className="mr-auto min-w-0 truncate text-ink-muted">{text}</span>
        {undo}
      </div>
    );
  }
  return (
    <div className="flex h-[52px] w-full items-center gap-2.5 px-2.5">
      <span className="opacity-50">
        <InboxRowPicture item={item} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] leading-[18px] text-ink-secondary">{name}</div>
        <div className="mt-0.5 truncate text-[12.5px] leading-[17px] text-ink-muted">{text}</div>
      </div>
      {undo}
    </div>
  );
}
