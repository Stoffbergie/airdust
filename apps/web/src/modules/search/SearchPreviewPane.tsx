import { useEffect, useRef } from "react";

import type { SearchResultView } from "@airdust/contracts";

import { listOwnNames } from "../chat/list/chatHeading.ts";
import { InboxChatPeek } from "../inbox/list/InboxChatPeek.tsx";
import { MailParagraphs } from "../mail/message/MailParagraphs.tsx";
import { boldMatches } from "./boldMatches.ts";
import { extractExactWords } from "./matchedWords.ts";
import { formatResultTime } from "./resultTime.ts";
import type { SearchCommandActions } from "./searchCommands.ts";
import { SearchPersonPreview } from "./SearchPersonPreview.tsx";
import { SearchResultPicture } from "./SearchResultPicture.tsx";
import type { SearchRowContext } from "./SearchRowLine.tsx";
import type { ShownPreview } from "./useSearchPreview.ts";

function PreviewHeading({
  shown: { result, preview },
  context: { chats, clock },
}: {
  readonly shown: ShownPreview;
  readonly context: SearchRowContext;
}) {
  const { chatId, title } = result;
  const text = preview?.kind === "text" ? preview : undefined;
  const chat = chatId === undefined ? undefined : chats.get(chatId);
  return (
    <header className="flex shrink-0 items-start gap-3 px-7 pb-3">
      <SearchResultPicture result={result} chat={chat} clock={clock} size="md" />
      <div className="min-w-0 flex-1">
        <h2 className="line-clamp-3 text-[16px] leading-7 font-[650] wrap-anywhere text-ink">
          {title}
        </h2>
        {text?.writer !== undefined && (
          <p className="truncate text-ink-muted">{`${text.writer.name}, ${formatResultTime(result, clock)}`}</p>
        )}
        {text?.facts.map((fact) => (
          <p key={fact} className="wrap-anywhere text-ink-muted">
            {fact}
          </p>
        ))}
      </div>
    </header>
  );
}

interface SearchPreviewPaneProps {
  /** Nothing for a line without something to see, such as an action. */
  readonly shown: ShownPreview | undefined;
  readonly context: SearchRowContext;
  readonly actions: SearchCommandActions;
  readonly onOpen: (result: SearchResultView) => void;
  readonly onClose: () => void;
}

function PreviewContent(
  props: Omit<SearchPreviewPaneProps, "shown"> & { readonly shown: ShownPreview },
) {
  const { shown, context } = props;
  const { result, preview } = shown;
  const chat = result.chatId === undefined ? undefined : context.chats.get(result.chatId);
  const hasFixedHeading = result.kind === "person" || preview?.kind === "chat";
  const startsAtNewest = preview?.kind === "chat" && preview.foundId === undefined;
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.querySelector("[data-found]")?.scrollIntoView({ block: "center" });
  }, []);

  const heading =
    result.kind === "person" ? (
      <SearchPersonPreview
        result={result}
        person={preview?.kind === "chat" ? preview.person : undefined}
        actions={props.actions}
        onOpen={() => props.onOpen(result)}
        onClose={props.onClose}
      />
    ) : (
      <PreviewHeading shown={shown} context={context} />
    );

  return (
    <div className="flex h-full flex-col pt-4 text-[14px] leading-[21px] [--avatar-ground:var(--color-pane)]">
      {hasFixedHeading && heading}
      <div
        ref={scrollRef}
        className={`min-h-0 flex-1 [scrollbar-width:none] overflow-y-auto ${startsAtNewest ? "flex flex-col-reverse" : ""}`}
      >
        {!hasFixedHeading && heading}
        <div className="mb-auto px-4 pb-4">
          {preview?.kind === "chat" && (
            <InboxChatPeek
              accountId={result.accountId}
              messages={preview.messages.map((message) =>
                message.id === preview.foundId
                  ? boldMatches(message, context.words, extractExactWords(context.text))
                  : message,
              )}
              ownNames={
                chat && listOwnNames({ ...chat, isDirectMessage: !("unreadForUser" in chat) })
              }
              foundId={preview.foundId}
              isInPane
            />
          )}
          {preview?.kind === "text" && (
            <div className="space-y-3 px-3 text-ink">
              <MailParagraphs messageId={result.id} paragraphs={preview.paragraphs} isPreview />
            </div>
          )}
          {preview === null && (
            <p className="px-3 text-ink-muted">
              {shown.hasFailed
                ? "This cannot be shown right now."
                : "There is nothing to show of this."}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** What the selected result says. The cursor stays in the search field when it is clicked. */
export function SearchPreviewPane(props: SearchPreviewPaneProps) {
  const { shown } = props;
  return (
    <section
      aria-label="Preview"
      onMouseDown={(event) => event.preventDefault()}
      className="min-w-0 flex-[11] bg-pane"
    >
      {shown !== undefined && <PreviewContent key={shown.key} {...props} shown={shown} />}
    </section>
  );
}
