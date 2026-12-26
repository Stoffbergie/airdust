import type { ChatBodyBlock, ChatLinkView } from "@airdust/contracts";

import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatText } from "./ChatText.tsx";
import { CodeBlock } from "./CodeBlock.tsx";
import { LinkPreview } from "./LinkPreview.tsx";
import { MessageFiles } from "./MessageFiles.tsx";

function EditedLabel() {
  return <span className="ml-1 text-[12px] text-ink-muted"> (edited)</span>;
}

function ChatBlock(props: {
  readonly block: ChatBodyBlock;
  readonly isEdited: boolean;
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const { kind, spans } = props.block;
  if (kind === "code") {
    return <CodeBlock code={spans.map((span) => span.text).join("")} />;
  }
  if (kind === "quote") {
    return (
      <blockquote className="border-l border-hairline-strong pl-3 text-[13px] leading-5 text-ink-secondary">
        <ChatText spans={spans} onOpenChannel={props.onOpenChannel} />
      </blockquote>
    );
  }
  return (
    <div>
      <ChatText
        spans={spans}
        suffix={props.isEdited ? <EditedLabel /> : null}
        onOpenChannel={props.onOpenChannel}
      />
    </div>
  );
}

function keyedLinks(links: ReadonlyArray<ChatLinkView>) {
  const seen = new Map<string, number>();
  return links.map((link) => {
    const base = `${link.url} ${link.title} ${link.pictureId ?? ""}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { key: count === 0 ? base : `${base} #${String(count)}`, link };
  });
}

/** Text, quotes, code, links and files of one Teams or Slack message. */
export function ChatMessageContent(props: {
  readonly msg: ChatEntry;
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const { msg } = props;
  const isEdited = msg.edited === true;
  const lastBlock = msg.blocks.at(-1);
  const editedText = isEdited && lastBlock?.kind === "text" ? lastBlock : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-2.5 [overflow-wrap:anywhere]">
      {msg.blocks.map((block, index) => (
        <ChatBlock
          key={`${msg.id}-${String(index)}`}
          block={block}
          isEdited={block === editedText}
          onOpenChannel={props.onOpenChannel}
        />
      ))}
      {keyedLinks(msg.links).map(({ key, link }) => (
        <LinkPreview key={key} itemId={msg.id} link={link} />
      ))}
      {msg.attachments.length > 0 && <MessageFiles itemId={msg.id} files={msg.attachments} />}
      {isEdited && editedText === undefined && <EditedLabel />}
    </div>
  );
}
