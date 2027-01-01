import type { AgentDraftDetailView, JumpPlace } from "../../../workspace/workspaceTypes.ts";
import { MailEntry } from "../../mail/message/MailEntry.tsx";

function cleanRecipientsLine(recipientsLine: string, time: string): string {
  const suffix = ` · ${time}`;
  return recipientsLine.endsWith(suffix) ? recipientsLine.slice(0, -suffix.length) : recipientsLine;
}

/** Shows the message an agent draft answers, in the conversation shape, with its cited sources. */
export function DraftConversationEntry(props: {
  readonly inboxId: string;
  readonly draft: AgentDraftDetailView;
  readonly onNavigateCitation: (section: JumpPlace, inboxId?: string, channelId?: string) => void;
}) {
  const { draft } = props;
  const { parentContext, citations } = draft;
  const recipients =
    parentContext === undefined
      ? ""
      : cleanRecipientsLine(parentContext.recipientsLine, parentContext.time);
  return (
    <div className="flex flex-col gap-[22px] px-6 pt-6 pb-5">
      {parentContext !== undefined && (
        <MailEntry
          id={`parent:${props.inboxId}`}
          face={{
            initials: parentContext.initials,
            tint: parentContext.tint,
            avatarUrl: parentContext.avatarUrl,
          }}
          name={parentContext.author}
          when={parentContext.time}
          recipients={
            draft.kind === "mail" &&
            recipients !== "" && (
              <p className="truncate text-[13px] leading-[22px] text-ink-muted">{recipients}</p>
            )
          }
        >
          <p className="text-[15px] leading-6 tracking-[-0.003em] whitespace-pre-wrap text-ink">
            {parentContext.excerpt}
            {parentContext.isExcerptCut === true && "…"}
          </p>
          {parentContext.isExcerptCut === true && (
            <p className="mt-1.5 text-[13px] leading-5 text-ink-muted">
              Only the start is shown. The reply quotes the whole message if it can still be read.
            </p>
          )}
        </MailEntry>
      )}
      {citations.length > 0 && (
        <div className="flex flex-col items-start gap-1.5 text-[12.5px] text-ink-secondary">
          <div className="text-[11.5px] font-medium text-ink-muted">Sources</div>
          {citations.map((cite) => (
            <button
              key={cite.index}
              type="button"
              onClick={() =>
                props.onNavigateCitation(cite.targetSection, cite.targetInboxId, cite.channelId)
              }
              className="cursor-pointer text-left hover:text-ink hover:underline"
            >
              <span className="mr-1.5 font-semibold text-ink">{cite.index}</span>
              {cite.authorName} · {cite.title} ({cite.time})
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
