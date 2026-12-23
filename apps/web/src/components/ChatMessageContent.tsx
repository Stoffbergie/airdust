import { FileText } from "lucide-react";

import type { ChatBodyBlock } from "@airdust/contracts";

import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatText } from "./ChatText.tsx";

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

function ChatFiles({ files }: { readonly files: ChatEntry["attachments"] }) {
  return (
    <div className="mt-0.5 flex flex-wrap gap-1.5">
      {files.map((file) => (
        <span
          key={file.id}
          title={file.name}
          className="inline-flex h-8 max-w-full min-w-0 items-center gap-2 rounded-[8px] bg-ink/5 pr-3 pl-2.5 text-[13px]"
        >
          <FileText
            size={15}
            strokeWidth={2}
            aria-hidden="true"
            className="shrink-0 text-ink-muted"
          />
          <span className="truncate font-medium">{file.name}</span>
          {file.sizeLabel.length > 0 && (
            <span className="shrink-0 text-[12px] text-ink-secondary tabular-nums">
              {file.sizeLabel}
            </span>
          )}
        </span>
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
    <div className="flex min-w-0 flex-col gap-1.5 [overflow-wrap:anywhere]">
      {msg.blocks.map((block, index) => (
        <ChatBlock
          key={`${msg.id}-${String(index)}`}
          block={block}
          isEdited={block === editedText}
          onOpenChannel={props.onOpenChannel}
        />
      ))}
      {msg.attachments.length > 0 && <ChatFiles files={msg.attachments} />}
      {isEdited && editedText === undefined && <EditedLabel />}
    </div>
  );
}
