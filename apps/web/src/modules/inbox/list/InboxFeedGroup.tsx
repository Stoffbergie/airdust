import type { HoverCardController } from "@ui-sdk/react/hover-card";
import { ListboxGroup, ListboxGroupLabel } from "@ui-sdk/react/listbox";

import type { RowsInView } from "../../../ui/behaviour/useRowsInView.ts";
import { WindowedRows } from "../../../ui/windowed-rows.tsx";
import type { RowNotice } from "../../../window/rowNotices.ts";
import type { InboxItem, RsvpStatus } from "../../../workspace/workspaceTypes.ts";
import { InboxFeedLine } from "./InboxFeedLine.tsx";
import { InboxFeedRow } from "./InboxFeedRow.tsx";
import { InboxNoticeRow } from "./InboxNoticeRow.tsx";
import { findRowTop, INBOX_SIZES, type InboxGroup } from "./inboxRows.ts";

/** The rows under one heading, which stays at the top of the list while they scroll by. */
export function InboxFeedGroup(props: {
  readonly group: InboxGroup;
  readonly listPadding: number;
  readonly inView: RowsInView;
  readonly kept: ReadonlyArray<number>;
  readonly pointedId?: string | undefined;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly noticeById: ReadonlyMap<string, RowNotice>;
  readonly hoverController: HoverCardController<InboxItem>;
}) {
  const { group, listPadding } = props;
  const { name, items, firstIndex, lines } = group;
  const { rowHeight, rowGap, labelHeight, groupMargin } = INBOX_SIZES[lines];
  const Row = lines === "one" ? InboxFeedLine : InboxFeedRow;
  return (
    <ListboxGroup style={{ marginTop: firstIndex === 0 ? 0 : groupMargin }}>
      <ListboxGroupLabel
        data-heading={name}
        style={{ height: labelHeight, top: -listPadding }}
        className={`sticky z-[1] bg-[var(--sheet-list)] text-[11.5px] font-medium text-ink-muted select-none ${
          lines === "one" ? "px-2 pt-2.5 pb-[3px] leading-4" : "px-2.5 pt-2 pb-1 leading-[17px]"
        }`}
      >
        {name}
      </ListboxGroupLabel>
      <WindowedRows
        count={items.length}
        rowHeight={rowHeight}
        rowGap={rowGap}
        top={findRowTop(group, 0)}
        inView={props.inView}
        kept={props.kept.map((index) => index - firstIndex)}
      >
        {(place) => {
          const item = items[place]!;
          const notice = props.noticeById.get(item.id);
          if (notice !== undefined) {
            return <InboxNoticeRow key={item.id} item={item} notice={notice} lines={lines} />;
          }
          return (
            <Row
              key={item.id}
              item={item}
              index={firstIndex + place}
              rsvp={props.rsvpById[item.id]}
              hoverController={props.hoverController}
              isPointed={item.id === props.pointedId}
            />
          );
        }}
      </WindowedRows>
    </ListboxGroup>
  );
}
