import { type InboxZeroFacts, InboxZeroPane } from "./InboxZeroPane.tsx";
import type { OpenMailFolder } from "./list/InboxFeedEmpty.tsx";

/** Beside the Inbox list while no row is open. Empty until a mail folder has been read. */
export function NothingSelectedPane(props: {
  readonly mailFolder?: OpenMailFolder | undefined;
  readonly zeroFacts: InboxZeroFacts;
  readonly accountFilter?: string | null | undefined;
  readonly folderLabel: string | null;
  readonly fixedNowMs?: number | undefined;
  readonly onClearFilter?: (() => void) | undefined;
}) {
  if (props.mailFolder !== undefined && props.mailFolder.status !== "ready") {
    return <main className="airdust-sheet-canvas" />;
  }
  return (
    <InboxZeroPane
      {...props.zeroFacts}
      accountFilter={props.accountFilter ?? null}
      folderLabel={props.folderLabel}
      fixedNowMs={props.fixedNowMs}
      onClearFilter={props.onClearFilter}
    />
  );
}
