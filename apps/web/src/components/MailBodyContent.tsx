import type { InboxItem, MailThreadDetail } from "../lib/workspaceTypes.ts";
import { MailHtmlFrame } from "./MailHtmlFrame.tsx";
import { MailNotDownloadedNote } from "./MailNotDownloadedNote.tsx";
import { MailParagraphs } from "./MailParagraphs.tsx";

/** The text of the open mail, or what stands in for it until it is there. */
export function MailBodyContent(props: {
  readonly item: InboxItem;
  readonly detailLoaded: boolean;
  readonly message: MailThreadDetail["messages"][number] | undefined;
  readonly onRetryLoad: (() => void) | undefined;
  readonly onFrameSettled: () => void;
}) {
  if (!props.detailLoaded && props.onRetryLoad !== undefined) {
    return (
      <p className="mt-6 text-[13.5px] text-ink-muted">
        This message could not be opened.{" "}
        <button
          type="button"
          onClick={props.onRetryLoad}
          className="cursor-pointer font-semibold text-ink hover:underline"
        >
          Try again
        </button>
      </p>
    );
  }
  if (!props.detailLoaded) {
    return (
      <div className="mt-6 max-w-[62ch] space-y-3" aria-busy="true" aria-label="Loading message">
        <div className="h-3.5 w-3/4 rounded bg-surface-selected opacity-70" />
        <div className="h-3.5 w-full rounded bg-surface-selected opacity-60" />
        <div className="h-3.5 w-5/6 rounded bg-surface-selected opacity-50" />
        <div className="h-3.5 w-2/3 rounded bg-surface-selected opacity-40" />
      </div>
    );
  }
  if (props.message?.bodyHtml !== undefined) {
    return <MailHtmlFrame html={props.message.bodyHtml} onSettled={props.onFrameSettled} />;
  }
  const paragraphs = props.message?.bodyParagraphs ?? [props.item.snippet];
  return (
    <div className="mt-6 max-w-[66ch] space-y-3.5 text-[15px] leading-[1.6] tracking-[-0.006em] text-ink">
      <MailParagraphs
        messageId={props.message?.id ?? props.item.id}
        paragraphs={paragraphs}
        isPreview={props.message?.isPartial !== false}
      />
      {props.message?.isPartial === true && <MailNotDownloadedNote />}
    </div>
  );
}
