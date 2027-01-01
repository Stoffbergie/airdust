import type { MailFolderStatus } from "../../mail/folders/useMailFolder.ts";

/** What the list needs to know about the mail folder it shows instead of the inbox. */
export interface OpenMailFolder {
  readonly status: MailFolderStatus;
  readonly loadMore: () => void;
  readonly retry: () => void;
}

/** Stands in for the list while it has no rows, and says which of the reasons it is. */
export function InboxFeedEmpty(props: {
  readonly title: string;
  readonly folder: OpenMailFolder | undefined;
  readonly readingFirstTime: boolean;
  readonly accountFilterLabel: string | null;
  readonly onClearFilter?: (() => void) | undefined;
}) {
  const isInbox = props.folder === undefined && props.accountFilterLabel === null;
  const isReading = props.folder?.status === "loading" || (props.readingFirstTime && isInbox);
  if (isReading) return <div className="flex-1" aria-busy="true" />;
  if (props.folder?.status === "failed") return null;
  return (
    <div className="flex flex-1 flex-col items-start gap-2 px-4 py-4 text-[12.5px] text-ink-muted">
      <span>
        {props.accountFilterLabel !== null && `Nothing waiting in ${props.accountFilterLabel}`}
        {isInbox && "Nothing new"}
        {props.folder !== undefined && `No messages in ${props.title}`}
      </span>
      {props.accountFilterLabel !== null && (
        <button
          type="button"
          onClick={props.onClearFilter}
          className="cursor-pointer font-semibold text-ink hover:underline"
        >
          Show all accounts
        </button>
      )}
    </div>
  );
}
