import type { ReactNode } from "react";

import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";

import { openExternalLink } from "../lib/desktopHost.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { AttachmentChip } from "./ui/attachment-chip.tsx";

function keyByOffset<T>(
  parts: ReadonlyArray<T>,
  lengthOf: (part: T) => number,
): ReadonlyArray<{ readonly key: string; readonly part: T }> {
  let offset = 0;
  return parts.map((part) => {
    const key = `at-${String(offset)}`;
    offset += lengthOf(part) + 1;
    return { key, part };
  });
}

function blockLength(block: ChatBodyBlock): number {
  return block.spans.reduce((total, span) => total + span.text.length + 1, 0);
}

function spanClassName(span: ChatTextSpan): string {
  const names: Array<string> = [];
  if (span.bold === true || span.mention === true) names.push("font-semibold");
  if (span.italic === true) names.push("italic");
  if (span.strike === true) names.push("line-through");
  if (span.code === true) {
    names.push("rounded-[4px] bg-surface-subtle px-1 py-px font-mono text-[0.9em]");
  }
  return names.join(" ");
}

function ChatSpan(props: {
  readonly span: ChatTextSpan;
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const { span, onOpenChannel } = props;
  const { channelId, href } = span;
  if (channelId !== undefined && href === undefined) {
    return (
      <button
        type="button"
        onClick={() => onOpenChannel(channelId)}
        className="inline cursor-pointer text-left font-medium underline decoration-hairline-strong underline-offset-2 hover:decoration-ink"
      >
        <span className={spanClassName({ ...span, mention: false })}>{span.text}</span>
      </button>
    );
  }
  if (href === undefined) return <span className={spanClassName(span)}>{span.text}</span>;
  return (
    <a
      href={href}
      title={href}
      onClick={(event) => {
        event.preventDefault();
        openExternalLink(href);
      }}
      className={`underline decoration-hairline-strong underline-offset-2 hover:decoration-ink ${spanClassName(span)}`}
    >
      {span.text}
    </a>
  );
}

function EditedLabel() {
  return <span className="text-[11px] text-ink-muted"> (edited)</span>;
}

function ChatBlock(props: {
  readonly block: ChatBodyBlock;
  readonly suffix: ReactNode;
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const spans = keyByOffset(props.block.spans, (span) => span.text.length).map(({ key, part }) => (
    <ChatSpan key={key} span={part} onOpenChannel={props.onOpenChannel} />
  ));
  if (props.block.kind === "code") {
    return (
      <pre className="overflow-x-auto rounded-[8px] border border-hairline bg-surface-subtle px-3 py-2 font-mono text-[12.5px] leading-[1.5]">
        {spans}
      </pre>
    );
  }
  if (props.block.kind === "quote") {
    return (
      <blockquote className="border-l border-hairline-strong pl-2.5 whitespace-pre-wrap text-ink-secondary">
        {spans}
      </blockquote>
    );
  }
  return (
    <p className="whitespace-pre-wrap">
      {spans}
      {props.suffix}
    </p>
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
      {keyByOffset(msg.blocks, blockLength).map(({ key, part }) => (
        <ChatBlock
          key={key}
          block={part}
          suffix={part === editedText ? <EditedLabel /> : null}
          onOpenChannel={props.onOpenChannel}
        />
      ))}
      {msg.attachments.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {msg.attachments.map((file) => (
            <AttachmentChip key={file.id} name={file.name} size={file.sizeLabel} />
          ))}
        </div>
      )}
      {isEdited && editedText === undefined && <EditedLabel />}
    </div>
  );
}
