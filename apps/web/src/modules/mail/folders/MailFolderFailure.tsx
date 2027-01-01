import type { OpenMailFolder } from "../../inbox/list/InboxFeedEmpty.tsx";

/** Says that the open mail folder, or more of it, could not be read, below the rows it has. */
export function MailFolderFailure(props: {
  readonly title: string;
  readonly folder: OpenMailFolder | undefined;
}) {
  if (props.folder?.status !== "failed") return null;
  return (
    <div className="flex flex-col items-start gap-2 px-4 py-4 text-[12.5px] text-ink-muted">
      <span>{props.title} could not be read from Apple Mail.</span>
      <button
        type="button"
        onClick={props.folder.retry}
        className="cursor-pointer font-semibold text-ink hover:underline"
      >
        Try again
      </button>
    </div>
  );
}
