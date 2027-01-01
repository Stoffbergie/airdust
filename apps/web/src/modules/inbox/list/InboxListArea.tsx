import type { ReactNode } from "react";

import { RowNoticeNews } from "../../../window/RowNoticeNews.tsx";
import type { RowNotice } from "../../../window/rowNotices.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { MailFolderFailure } from "../../mail/folders/MailFolderFailure.tsx";
import type { InboxLines } from "../../settings/look.ts";
import { InboxFeedEmpty, type OpenMailFolder } from "./InboxFeedEmpty.tsx";
import { InboxFeedList, type InboxRowListProps } from "./InboxFeedList.tsx";

/** The chats or the mail of a folder, with what there is to say above and below them. */
export function InboxListArea(props: {
  readonly title: string;
  readonly rows: ReadonlyArray<InboxItem>;
  readonly noticeById: ReadonlyMap<string, RowNotice>;
  readonly rowProps: InboxRowListProps;
  readonly lines: InboxLines;
  readonly listKey: string;
  readonly folder?: OpenMailFolder | undefined;
  readonly meetingsNow: ReactNode;
  readonly mailClosedNote: ReactNode;
  readonly readingFirstTime: boolean;
  readonly accountFilterLabel?: string | null | undefined;
  readonly onClearFilter?: (() => void) | undefined;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
  readonly onClickSelected: (id: string) => void;
}) {
  const { title, rows, noticeById, folder } = props;
  return (
    <>
      <RowNoticeNews noticeById={noticeById} />
      {props.meetingsNow}
      {rows.length === 0 ? (
        <InboxFeedEmpty
          title={title}
          folder={folder}
          readingFirstTime={props.readingFirstTime}
          accountFilterLabel={props.accountFilterLabel ?? null}
          onClearFilter={props.onClearFilter}
        />
      ) : (
        <InboxFeedList
          {...props.rowProps}
          lines={props.lines}
          listKey={props.listKey}
          isChats={folder === undefined}
          items={rows}
          noticeById={noticeById}
          onReachEnd={folder?.loadMore}
          onSelectItem={props.onSelectItem}
          onClickSelected={props.onClickSelected}
        />
      )}
      <MailFolderFailure title={title} folder={folder} />
      {props.mailClosedNote}
    </>
  );
}
