import type { ChatBodyBlock } from "@airdust/contracts";

import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatText } from "./ChatText.tsx";
import { FileRow } from "./ui/file-row.tsx";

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
    return (
      <pre className="overflow-x-auto rounded-[8px] border border-hairline bg-surface-subtle px-3 py-2 font-mono text-[12.5px] leading-[19px]">
        {spans.map((span) => span.text).join("")}
      </pre>
    );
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

function ChatFiles({ msg }: { readonly msg: ChatEntry }) {
  return (
    <div className="grid justify-items-start gap-0.5">
      {msg.attachments.map((file) => (
        <FileRow key={file.id} itemId={msg.id} file={file} />
      ))}
    </div>
  );
}

/** Text, quotes, code and files of one Teams or Slack message. */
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
      {msg.attachments.length > 0 && <ChatFiles msg={msg} />}
      {isEdited && editedText === undefined && <EditedLabel />}
    </div>
  );
}
